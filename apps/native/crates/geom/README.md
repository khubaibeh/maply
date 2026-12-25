# mappd-geom

Pure geometry for the native maply app. It ports the math of these web files:

- `apps/web/src/domain/geometry.ts`
- `apps/web/src/domain/bounds.ts`
- `apps/web/src/domain/rotation.ts`
- `apps/web/src/domain/path/bezier.ts`

The crate depends only on `kurbo` and `libm`. It knows nothing of the document model, the engine or rune.

## Number rules

Results match the web app bit for bit where the platform allows it.

- `num::round` copies `Math.round`: halves round up, and the sign of zero survives.
- `num::hypot` copies the V8 `Math.hypot` sum. `f64::hypot` gives other last bits.
- `num::sin` and `num::cos` port the fdlibm code in V8 `src/base/ieee754.cc` (V8 14.6, Node 26.15). The `libm` crate follows musl, which gives other last bits on about 2% of angles. See [NOTICE-fdlibm](NOTICE-fdlibm) for the fdlibm and V8 notice.
- `tests/fixtures/trig.txt` holds Node values for 6296 angles. `tests/trig.rs` checks them bit for bit. Run `node tests/fixtures/trig.mjs` to make the file again.
- Chrome builds V8 with clang and GN, which turns on `V8_USE_LIBM_TRIG_FUNCTIONS`. There `Math.sin` and `Math.cos` come from glibc and can differ from Node in the last bit. This crate follows Node.
- `num::atan2` comes from `libm`. It matches V8 on every angle the review checked.
- `num::min` and `num::max` return NaN when either side is NaN, like `Math.min` and `Math.max`.
- The crate keeps its own split, box, nearest point and matrix inverse code. The kurbo versions give other numbers.
- `kurbo` gives the value types: `Point`, `Vec2`, `Rect`, `Size`, `Affine`, `Line`, `QuadBez`, `CubicBez` and `BezPath`.

## Types

| Type | Meaning |
|---|---|
| `frame::Frame` | The web `Rect`: `x`, `y`, `width`, `height`. |
| `kurbo::Rect` | A four-edge box: `Float64Array` boxes and the web `Edges`. |
| `shape::Shape` | The geometry of one element: `Rect`, `Circle`, `Path`, `Text` or `Image`. |
| `shape::Body` | The frame and optional rotation of a rect, text or image. |
| `shape::Paint` | Fill (`Fill::Empty` or `Fill::Filled`) and optional stroke width. |
| `path::Ends` | `AsWritten`, or `Closed` for the legacy `closed` flag. |
| `path::Span` | One walked span: move, line, quad, cubic or close. |
| `bezier::Budget` | A shared step budget for subdivision. |
| `fit::Change` | A borrowed add, update or remove for `confine`. |

The model maps each element to a `Shape` and back. Ids, names, colors, order and lock state stay in the model.

## Behavior notes

- `hit_shape` does not check visibility. The caller skips hidden elements first.
- `transformed` and `resized_member` return `Err(Skew)` where the web code throws.
- `fit_inside`, `fit_change` and `fit_group` return `None` when the web code returns the same object.
- `confine` returns the changed `after` shapes by index. An empty list means no change.
- In `ConfineMode::Edit`, a non-empty result means the caller drops the change set transform. `ConfineMode::Turn` keeps it.
- Path functions take any `IntoIterator<Item = PathEl>`, so any path store can feed them.
- `path_bounds` walks the whole path on each call. The web app caches bounds per chunk. Cache in the caller if needed.

## Web to Rust

### rotation.ts

| Web | Rust |
|---|---|
| `normalizeAngle` | `rotation::normalize_angle` |
| `quarterTurn` | `rotation::quarter_turn` |
| `cosSin` | `rotation::cos_sin` |
| `turnAbout` | `rotation::turn_about` |
| `turnPoint` | `rotation::turn_point` |
| `centreOf` | `rotation::centre_of` |
| `toLocal`, `toWorld` | `rotation::to_local`, `rotation::to_world` |
| `cornersOf` | `rotation::corners_of` |
| `turnedBox` | `rotation::turned_box` |
| `outerBox` | `rotation::outer_box` |
| `withRotation` | `rotation::stored_rotation` |
| `polygonsMeet` | `rotation::polygons_meet` |
| `turnable`, `angleOf` | `Shape::body`, `Shape::angle` |

### geometry.ts

| Web | Rust |
|---|---|
| `identity` | `kurbo::Affine::IDENTITY` |
| `translation` | `affine::translation` |
| `scaling` | `affine::scaling` |
| `compose` | `affine::compose` |
| point mapping | `affine::apply` |
| `determinant` | `affine::determinant` |
| `invert` | `affine::invert` |
| `isIdentity` | `affine::is_identity` |
| `isTranslation` | `affine::is_translation` |
| `conditionNumber` | `affine::condition_number` |
| `isSingular` | `affine::is_singular` |
| `mapBox` | `affine::map_box` |
| `ScaleProblem`, `scaleProblem` | `affine::ScaleProblem`, `affine::scale_problem` |
| `rasterPad` | `shape::RASTER_PAD` |
| `textOverhang` | `shape::text_overhang` |
| `anchorX`, `anchorY` | `Shape::anchor` |
| `paintPad` | `Shape::paint_pad` |
| `paintBounds` | `Shape::paint_bounds` |
| `paintBoundsAt` | `Shape::paint_bounds_at` |
| `shapeRect` | `Shape::shape_rect` |
| `ownRect` | `Shape::own_rect` |
| `sizeOf` | `Shape::size` |
| `placeElement` | `Shape::placed` |
| `translateElement` | `Shape::translated` |
| `skews` | `Shape::skews` |
| `transformElement` | `Shape::transformed` |
| `turnElement` | `Shape::turned` |
| `resizeMember` | `Shape::resized_member` |
| `marqueeHit` | `hit::marquee_hit` |
| `pickBudget` | `hit::PICK_BUDGET` |
| `PathPick`, `pickPath` | `hit::PathPick`, `hit::pick_path` |
| `hitElement` | `hit::hit_shape` |
| `rectContains` | `Frame::contains_edges` |
| `rectsIntersect` | `Frame::meets_edges` |
| `normalizeRect` | `Frame::from_corners` |

### bounds.ts

| Web | Rust |
|---|---|
| `slack` | `frame::SLACK` |
| `unionRect` | `Frame::union` |
| `unionOf` | `frame::union_of` |
| `holdsEdges`, `holds` | `Frame::holds_edges`, `Frame::holds` |
| `limitsFor` | `frame::limits_for` |
| `clampShift` | `frame::clamp_shift` |
| `Edges` | `kurbo::Rect` |
| `reach` | `frame::reach` |
| `scaleInto` | `frame::scale_into` with `frame::Aspect` |
| `clampEdges` | `frame::clamp_edges` |
| `fitScale` | `frame::fit_scale` |
| `frameAround` | `frame::frame_around` |
| `slanted` | `fit::slanted` |
| `tidy` | `fit::tidy` |
| `fitInside` | `fit::fit_inside` |
| `fitChange` | `fit::fit_change` |
| `turnShift` | `fit::turn_shift` |
| `confine` | `fit::confine` with `fit::ConfineMode` |
| `fitGroup` | `fit::fit_group` |

### path/bezier.ts

| Web | Rust |
|---|---|
| `Vec` | `kurbo::Point`, `kurbo::Vec2` |
| `Cubic`, `Quad` | `kurbo::CubicBez`, `kurbo::QuadBez` |
| `relEps` | `bezier::REL_EPS` |
| `allowance` | `bezier::allowance` |
| `cubicAt`, `quadAt` | `bezier::cubic_at`, `bezier::quad_at` |
| `cubicDerivative` | `bezier::cubic_derivative` |
| `splitCubic`, `splitQuad` | `bezier::split_cubic`, `bezier::split_quad` |
| `elevate` | `bezier::elevate` |
| `lineCubic` | `bezier::line_cubic` |
| `cubicBox`, `quadBox` | `bezier::cubic_box`, `bezier::quad_box` |
| `include`, `emptyBox` | `bezier::include`, `bezier::empty_box` |
| `wangSteps` | `bezier::wang_steps` |
| `Nearest` | `bezier::Nearest` |
| `segmentNearest` | `bezier::segment_nearest` |
| `nearestOnCubic` | `bezier::nearest_on_cubic` with `bezier::NEAREST_BUDGET` |
| `inverseCubic`, `inverseQuad` | `bezier::inverse_cubic`, `bezier::inverse_quad` |
| `FitInput` | `bezier::FitInput` with `bezier::Sample` |
| `fitFixedTangents` | `bezier::fit_fixed_tangents` |
| `BendSolve`, `bendCubic` | `bezier::CubicBend`, `bezier::bend_cubic` |
| `bendQuad` | `bezier::QuadBend`, `bezier::bend_quad` |
| `autoTangent` | `bezier::auto_tangent` |
| `snapAngle` | `bezier::snap_angle` |

### path/path.ts, the parts this crate needs

| Web | Rust |
|---|---|
| `walkPath`, `SpanVisitor` | `path::spans`, `path::Span` |
| `PathData.bounds` | `path::path_bounds` |
| `mapPath`, `mapPathLinear` | `path::map_points` |

## Tests

`cargo test` runs the ported web cases and the new cases.

| File | Content |
|---|---|
| `tests/geometry.rs` | port of `geometry.test.ts` |
| `tests/rotation.rs` | port of `rotation.test.ts` |
| `tests/bezier.rs` | port of `path/bezier.test.ts` |
| `tests/curves.rs` | the other bezier exports |
| `tests/matrices.rs` | the affine and rotation helpers |
| `tests/shapes.rs` | shape bounds, moves, turns and resizes |
| `tests/picking.rs` | hit tests and marquee tests |
| `tests/fitting.rs` | frame helpers and fitting |
| `src/num.rs` | the JS number rules |
