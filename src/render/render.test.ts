import { describe, expect, it } from "vitest";
import type { CellView } from "../engine/types";
import { cellAtPoint, computeLayout, showsGridLines } from "./layout";
import { buildPalette, fillPixels } from "./pixels";

describe("computeLayout", () => {
  it("uses whole-pixel cells, limited by the tighter side", () => {
    // 600×400 CSS px for a 64×32 grid: 600/64 = 9.4, 400/32 = 12.5, so 9 px cells.
    const layout = computeLayout(64, 32, 600, 400, 1);
    expect(layout).toMatchObject({ cellSize: 9, pixelWidth: 576, pixelHeight: 288 });
    expect([layout.cssWidth, layout.cssHeight]).toEqual([576, 288]);
  });

  it("counts device pixels on high-density screens", () => {
    // 2 device pixels per CSS pixel: 300 CSS px = 600 device px, 600/64 = 9.4 → 9.
    const layout = computeLayout(64, 64, 300, 300, 2);
    expect(layout).toMatchObject({ cellSize: 9, pixelWidth: 576, cssWidth: 288 });
  });

  it("fills the space with fractional cells when whole pixels would waste over 20% of it", () => {
    // 940 px for 512 cells is 1.84 px per cell. Rounding down to 1 px would leave the grid at
    // 512 px, barely half the room; so use the exact size instead.
    const layout = computeLayout(512, 512, 1600, 940, 1);
    expect(layout.cellSize).toBeCloseTo(940 / 512);
    expect([layout.pixelWidth, layout.pixelHeight]).toEqual([940, 940]);
    // 940 / 256 = 3.67 px; rounding down to 3 loses 18%, which is acceptable.
    expect(computeLayout(256, 256, 1600, 940, 1).cellSize).toBe(3);
  });

  it("scales down with fractional cells when the grid has more cells than pixels", () => {
    const layout = computeLayout(2048, 1024, 512, 512, 1);
    expect(layout.cellSize).toBe(0.25);
    expect([layout.pixelWidth, layout.pixelHeight]).toEqual([512, 256]);
  });

  it("never collapses to an empty canvas", () => {
    const layout = computeLayout(32, 32, 0, 0, 1);
    expect(layout.pixelWidth).toBeGreaterThanOrEqual(1);
    expect(layout.pixelHeight).toBeGreaterThanOrEqual(1);
  });

  it("shows grid lines only for cells of at least 6 CSS pixels", () => {
    expect(showsGridLines(computeLayout(10, 10, 60, 60, 1), 1)).toBe(true);
    expect(showsGridLines(computeLayout(10, 10, 59, 59, 1), 1)).toBe(false);
    // 10 device px on a 2× screen is only 5 CSS px.
    expect(showsGridLines(computeLayout(10, 10, 50, 50, 2), 2)).toBe(false);
  });
});

describe("cellAtPoint", () => {
  const layout = computeLayout(4, 2, 40, 40, 1); // 10 px cells, 40×20 canvas

  it("maps points to cells, edges included", () => {
    expect(cellAtPoint(layout, 0, 0)).toEqual({ x: 0, y: 0 });
    expect(cellAtPoint(layout, 9.99, 10)).toEqual({ x: 0, y: 1 });
    expect(cellAtPoint(layout, 39.9, 19.9)).toEqual({ x: 3, y: 1 });
  });

  it("returns null outside the grid", () => {
    expect(cellAtPoint(layout, -0.1, 5)).toBeNull();
    expect(cellAtPoint(layout, 40, 5)).toBeNull();
    expect(cellAtPoint(layout, 5, 20)).toBeNull();
    expect(cellAtPoint(layout, Number.NaN, 5)).toBeNull();
  });

  it("works for scaled-down grids", () => {
    const small = computeLayout(1000, 1000, 100, 100, 1); // 0.1 px per cell
    expect(cellAtPoint(small, 50, 99.99)).toEqual({ x: 500, y: 999 });
  });
});

describe("pixels", () => {
  const dead = { r: 1, g: 2, b: 3, a: 255 };
  const alive = { r: 200, g: 100, b: 50, a: 255 };

  it("packs palette colors in ImageData byte order (R, G, B, A)", () => {
    const palette = buildPalette(dead, alive);
    const bytes = new Uint8Array(palette.buffer);
    expect([...bytes.subarray(0, 4)]).toEqual([1, 2, 3, 255]);
    expect([...bytes.subarray(4, 8)]).toEqual([200, 100, 50, 255]);
    expect(palette[7]).toBe(palette[1]); // other states draw as alive for now
  });

  it("reads cells through offset and stride, skipping the halo", () => {
    // A 2×2 grid inside a 4-wide buffer with a 1-cell halo of 9s that must not be drawn.
    // biome-ignore format: laid out as the grid it represents
    const data = Uint8Array.of(
      9, 9, 9, 9,
      9, 1, 0, 9,
      9, 0, 1, 9,
      9, 9, 9, 9,
    );
    const view: CellView = { data, offset: 5, stride: 4, width: 2, height: 2 };
    const palette = buildPalette(dead, alive);
    const pixels = new Uint32Array(4);
    fillPixels(view, pixels, palette);
    expect([...pixels]).toEqual([palette[1], palette[0], palette[0], palette[1]]);
  });
});
