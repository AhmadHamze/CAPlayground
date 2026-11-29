# src/ui — React

Pages, components, routing and settings stores.

Rules:
- React is for controls, layout and routing only. Never per-cell data in React state, and no cell access inside render functions.
- Talks to the engine through a controller and the engine interface, never through the WASM module directly.
