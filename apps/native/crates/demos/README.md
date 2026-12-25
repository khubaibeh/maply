# mappd-demos

The demo projects, built the same way as the web app builds them.

- `make_elements(count, seed, span)` makes the "Demo 50,000" shapes. The web calls it with `count = 50000`, `seed = now_ms % 1000` and `span = 10000`.
- `make_turned_elements` adds turned rects, turned text and empty images.
- `starry_night(bytes)` builds the "starry-night" document from the packed demo file. Pass `mappd_theme::STARRY_NIGHT_DEMO`.
- `polyline` and `smooth_curve` build path data with the web point types.

Tests compare the output with lines made by the web app, byte for byte.
