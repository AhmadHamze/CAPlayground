# src/render — drawing engine state

Draws engine state to a canvas (Canvas 2D now, Three.js later).

Rules:
- Knows nothing about React: no imports from `react` or `src/ui/`.
- Owns the single function that maps pointer coordinates to cells.
- Reads cells from the engine without copying them.
