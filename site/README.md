# Showcase site

The single-page showcase for maps.codefromhome.com. It is drawn entirely in code: WebGL for the map, and Canvas or SVG for the interface. There is no video, and no images beyond small icons.

Performance budget: under 60 KB before first paint. The 3D scene loads afterwards and respects `prefers-reduced-motion`.

## Source

`src/` holds the page as deployed at https://maps.codefromhome.com:

- `index.html` and `showcase.css`: the page and its styling.
- `main.ts`: the live trip planner, the hero route and the open-books figures.
- `scene.ts`: the three.js glass city and the route glow. It loads after first paint.

At runtime the page reads `/showcase/city.json` (downtown buildings from OpenStreetMap, ODbL) and `/showcase/operating-cost.json` (Azure cost totals). It also calls the public demo routing API on the same origin. API-key management stays in the private MapForHuman service.
