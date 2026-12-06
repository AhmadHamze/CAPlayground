# fixtures — shared test data

Patterns with their expected behavior, used by both the Rust tests (`crates/engine/tests/fixtures.rs`) and the TypeScript tests (`src/engine/fixtures.test.ts`). They are data on purpose, so the expected behavior can be reviewed without reading Rust.

## Format

Each file is ordinary RLE (the standard Life pattern format) with one or more expectation lines:

```
#N Glider
#C test: spaceship period=4 dx=1 dy=1
x = 3, y = 3, rule = B3/S23
bob$2bo$3o!
```

| Expectation | Passes when |
|---|---|
| `still` | the grid is unchanged after one generation |
| `oscillator period=N` | the grid equals its start after N generations, and not at any earlier generation |
| `spaceship period=N dx=X dy=Y` | after N generations the live cells are the starting ones shifted by (X, Y); y grows downwards |
| `population after=N count=M` | exactly M cells are alive after N generations |
| `evolve after=N expect=RLE` | after N generations the grid matches the RLE body exactly (dead cells included) |

## The grid each fixture runs on

- **With a bounded-grid suffix** on the rule (Golly's notation): `rule = B3/S23:T8,8` is an 8×8 torus (`wrap` boundary), `:P8,8` an 8×8 grid with dead edges. The pattern is placed at the top-left corner, so the RLE body also describes the grid's top-left area; `expect=` bodies are compared the same way.
- **Without a suffix:** the pattern is placed in the middle of a dead-edge grid with enough margin on every side that the edges can't influence the result (activity spreads at most one cell per generation).

## Where expected results come from

Periods and speeds of the classic patterns are well known (LifeWiki). Hand-made cases say how their result was obtained in a `#C` line.
