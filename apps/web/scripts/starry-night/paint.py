import argparse
import gzip
import itertools
import math
import struct
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

TOTAL = 200_000
SCALE = 2
CELL = 16
SEED = 1889
MAGIC = b"MPDS"
VERSION = 1


@dataclass(frozen=True)
class Layer:
    radius: float
    grid: int
    threshold: float
    steps: int
    blur: float
    rho: float


LAYERS = [
    Layer(radius=9.0, grid=12, threshold=0.0, steps=3, blur=4.0, rho=10.0),
    Layer(radius=5.5, grid=7, threshold=24.0, steps=3, blur=2.2, rho=7.0),
    Layer(radius=3.5, grid=4, threshold=30.0, steps=3, blur=1.2, rho=5.0),
    Layer(radius=2.3, grid=3, threshold=42.0, steps=2, blur=0.7, rho=3.5),
    Layer(radius=1.5, grid=2, threshold=0.0, steps=2, blur=0.0, rho=2.5),
]


@dataclass(frozen=True)
class Mark:
    layer: int
    points: list[tuple[float, float]]
    radius: float
    color: tuple[int, int, int]


def rgb_of(color: np.ndarray) -> tuple[int, int, int]:
    r, g, b = (round(float(v)) for v in np.clip(color, 0, 255))
    return r, g, b


def blurred(img: np.ndarray, sigma: float) -> np.ndarray:
    if sigma <= 0:
        return img.copy()
    return ndi.gaussian_filter(img, sigma=(sigma, sigma, 0))


def flow(lum: np.ndarray, pre: float, rho: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    g = ndi.gaussian_filter(lum, max(pre, 0.6))
    gx = ndi.sobel(g, axis=1)
    gy = ndi.sobel(g, axis=0)
    jxx = ndi.gaussian_filter(gx * gx, rho)
    jxy = ndi.gaussian_filter(gx * gy, rho)
    jyy = ndi.gaussian_filter(gy * gy, rho)
    angle = 0.5 * np.arctan2(2 * jxy, jxx - jyy) + math.pi / 2
    spread = np.sqrt((jxx - jyy) ** 2 + 4 * jxy**2)
    coherence = spread / (jxx + jyy + 1e-6)
    return np.cos(angle), np.sin(angle), coherence


def block_seeds(diff: np.ndarray, grid: int, rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    h, w = diff.shape
    hb, wb = h // grid, w // grid
    oy = rng.integers(0, h - hb * grid + 1)
    ox = rng.integers(0, w - wb * grid + 1)
    cut = diff[oy : oy + hb * grid, ox : ox + wb * grid]
    blocks = cut.reshape(hb, grid, wb, grid).transpose(0, 2, 1, 3).reshape(hb, wb, grid * grid)
    mean = blocks.mean(axis=2)
    arg = blocks.argmax(axis=2)
    by, bx = np.mgrid[0:hb, 0:wb]
    ys = oy + by * grid + arg // grid
    xs = ox + bx * grid + arg % grid
    return mean.ravel(), ys.ravel(), xs.ravel()


def trace(
    x0: float,
    y0: float,
    layer: Layer,
    ref: np.ndarray,
    canvas: np.ndarray,
    fx: np.ndarray,
    fy: np.ndarray,
    color: np.ndarray,
    radius: float,
) -> list[tuple[float, float]]:
    h, w = ref.shape[:2]
    pad = radius + 0.5
    step = layer.radius * 1.7
    limit = 38.0 + layer.radius * 2.0

    def walk(sign: float) -> list[tuple[float, float]]:
        out: list[tuple[float, float]] = []
        x, y = x0, y0
        lx, ly = 0.0, 0.0
        for i in range(layer.steps):
            ix, iy = int(x), int(y)
            dx, dy = float(fx[iy, ix]), float(fy[iy, ix])
            if i == 0:
                dx, dy = dx * sign, dy * sign
            elif dx * lx + dy * ly < 0:
                dx, dy = -dx, -dy
            if i > 0:
                dx, dy = 0.75 * dx + 0.25 * lx, 0.75 * dy + 0.25 * ly
                n = math.hypot(dx, dy) or 1.0
                dx, dy = dx / n, dy / n
            nx, ny = x + dx * step, y + dy * step
            if not (pad <= nx <= w - pad and pad <= ny <= h - pad):
                break
            jx, jy = int(nx), int(ny)
            here = ref[jy, jx]
            if float(np.linalg.norm(here - color)) > limit:
                break
            if i > 0 and np.linalg.norm(here - canvas[jy, jx]) < np.linalg.norm(here - color):
                break
            out.append((nx, ny))
            x, y, lx, ly = nx, ny, dx, dy
        return out

    ahead = walk(1.0)
    back = walk(-1.0)
    return [*reversed(back), (x0, y0), *ahead]


def paint(draw: ImageDraw.ImageDraw, mark: Mark) -> None:
    r = mark.radius
    if len(mark.points) == 1:
        x, y = mark.points[0]
        draw.ellipse((x - r, y - r, x + r, y + r), fill=mark.color)
        return
    draw.line(mark.points, fill=mark.color, width=max(1, round(r * 2)), joint="curve")
    for x, y in (mark.points[0], mark.points[-1]):
        draw.ellipse((x - r, y - r, x + r, y + r), fill=mark.color)


def underpaint(img: np.ndarray, draw: ImageDraw.ImageDraw) -> list[tuple[int, int, int]]:
    h, w = img.shape[:2]
    base = blurred(img, 3.0)
    colors = []
    for y0 in range(0, h, CELL):
        for x0 in range(0, w, CELL):
            color = rgb_of(base[y0 : y0 + CELL, x0 : x0 + CELL].reshape(-1, 3).mean(axis=0))
            colors.append(color)
            draw.rectangle((x0, y0, min(w, x0 + CELL) - 1, min(h, y0 + CELL) - 1), fill=color)
    return colors


def strokes(img: np.ndarray, canvas_img: Image.Image, budget: int) -> list[Mark]:
    rng = np.random.default_rng(SEED)
    h, w = img.shape[:2]
    lum = img @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    draw = ImageDraw.Draw(canvas_img)
    marks: list[Mark] = []
    for index, layer in enumerate(LAYERS):
        ref = blurred(img, layer.blur)
        tint = blurred(img, max(layer.blur, layer.radius * 0.5))
        fx, fy, coherence = flow(lum, layer.blur, layer.rho)
        canvas = np.asarray(canvas_img, dtype=np.float32)
        diff = ndi.gaussian_filter(np.linalg.norm(canvas - ref, axis=2), 1.0)
        mean, ys, xs = block_seeds(diff, layer.grid, rng)
        if index == len(LAYERS) - 1:
            order = rng.permutation(np.argsort(-mean, kind="stable")[: max(0, budget)])
        else:
            order = rng.permutation(np.nonzero(mean > layer.threshold)[0])
        made: list[Mark] = []
        for k in order:
            if budget <= 0:
                break
            jitter = rng.uniform(-0.5, 0.5, 2) * layer.grid * 0.5
            radius = layer.radius * float(rng.uniform(0.85, 1.15))
            pad = radius + 0.5
            x0 = min(w - pad, max(pad, float(xs[k]) + 0.5 + jitter[0]))
            y0 = min(h - pad, max(pad, float(ys[k]) + 0.5 + jitter[1]))
            color = tint[int(y0), int(x0)]
            if coherence[int(y0), int(x0)] < 0.12:
                points = [(x0, y0)]
            else:
                points = trace(x0, y0, layer, ref, canvas, fx, fy, color, radius)
            made.append(Mark(layer=index + 1, points=points, radius=radius, color=rgb_of(color)))
            budget -= 1
        for mark in made:
            paint(draw, mark)
        marks.extend(made)
        dots = sum(1 for mark in made if len(mark.points) == 1)
        print(f"layer {index + 1}: strokes={len(made) - dots} dots={dots} left={budget}", file=sys.stderr)
    return marks


def planes(colors: list[tuple[int, int, int]]) -> bytes:
    return bytes(c[0] for c in colors) + bytes(c[1] for c in colors) + bytes(c[2] for c in colors)


def encode(width: int, height: int, background: tuple[int, int, int], rects: list[tuple[int, int, int]], marks: list[Mark]) -> bytes:
    heads, radii, xs, ys, dxs, dys = [], [], [], [], [], []
    for mark in marks:
        if not 1 <= len(mark.points) <= 7:
            raise ValueError(f"a mark has {len(mark.points)} points")
        heads.append(mark.layer << 3 | len(mark.points))
        radius = round(mark.radius * SCALE * 8)
        if radius > 255:
            raise ValueError(f"radius {mark.radius} does not fit")
        radii.append(radius)
        at = [(round(x * SCALE * 2), round(y * SCALE * 2)) for x, y in mark.points]
        xs.append(at[0][0])
        ys.append(at[0][1])
        for (ax, ay), (bx, by) in itertools.pairwise(at):
            if not (-128 <= bx - ax <= 127 and -128 <= by - ay <= 127):
                raise ValueError("a step does not fit in one byte")
            dxs.append(bx - ax)
            dys.append(by - ay)
    head = MAGIC + struct.pack("<BB3BHHI", VERSION, CELL * SCALE, *background, width * SCALE, height * SCALE, len(marks))
    body = [
        planes(rects),
        bytes(heads),
        bytes(radii),
        planes([mark.color for mark in marks]),
        np.array(xs, dtype="<u2").tobytes(),
        np.array(ys, dtype="<u2").tobytes(),
        np.array(dxs, dtype="i1").tobytes(),
        np.array(dys, dtype="i1").tobytes(),
    ]
    return gzip.compress(head + b"".join(body), compresslevel=9, mtime=0)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("image", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--preview", type=Path)
    args = parser.parse_args()
    img = np.asarray(Image.open(args.image).convert("RGB"), dtype=np.float32)
    h, w = img.shape[:2]
    canvas_img = Image.new("RGB", (w, h))
    rects = underpaint(img, ImageDraw.Draw(canvas_img))
    marks = strokes(img, canvas_img, TOTAL - len(rects))
    background = rgb_of(img.reshape(-1, 3).mean(axis=0))
    data = encode(w, h, background, rects, marks)
    args.out.write_bytes(data)
    if args.preview is not None:
        canvas_img.save(args.preview)
    print(f"rects={len(rects)} marks={len(marks)} bytes={len(data)}", file=sys.stderr)


if __name__ == "__main__":
    main()
