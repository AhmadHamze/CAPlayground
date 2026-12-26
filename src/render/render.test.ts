import { describe, expect, it } from "vitest";
import type { CellView } from "../engine/types";
import {
  cellAtPoint,
  computeLayout,
  panView,
  showsGridLines,
  visibleCells,
  zoomView,
} from "./layout";
import { buildPalette, fillPixels } from "./pixels";

describe("computeLayout", () => {
  it("fills the area with the canvas and centers whole-pixel cells, limited by the tighter side", () => {
    // 600×400 CSS px for a 64×32 grid: 600/64 = 9.4, 400/32 = 12.5, so 9 px cells.
    const layout = computeLayout(64, 32, 600, 400, 1);
    expect(layout).toMatchObject({ cellSize: 9, pixelWidth: 600, pixelHeight: 400 });
    expect([layout.cssWidth, layout.cssHeight]).toEqual([600, 400]);
    // The 576×288 grid in the middle: (600 - 576) / 2 = 12, (400 - 288) / 2 = 56.
    expect([layout.offsetX, layout.offsetY]).toEqual([12, 56]);
    expect(layout.view).toEqual({ zoom: 1, centerX: 32, centerY: 16 });
  });

  it("counts device pixels on high-density screens", () => {
    // 2 device pixels per CSS pixel: 300 CSS px = 600 device px, 600/64 = 9.4 → 9.
    const layout = computeLayout(64, 64, 300, 300, 2);
    expect(layout).toMatchObject({ cellSize: 9, pixelWidth: 600, cssWidth: 300, offsetX: 12 });
  });

  it("fills the space with fractional cells when whole pixels would waste over 20% of it", () => {
    // 940 px for 512 cells is 1.84 px per cell. Rounding down to 1 px would leave the grid at
    // 512 px, barely half the room; so use the exact size instead.
    const layout = computeLayout(512, 512, 1600, 940, 1);
    expect(layout.cellSize).toBeCloseTo(940 / 512);
    expect([layout.offsetX, layout.offsetY]).toEqual([330, 0]);
    // 940 / 256 = 3.67 px; rounding down to 3 loses 18%, which is acceptable.
    expect(computeLayout(256, 256, 1600, 940, 1).cellSize).toBe(3);
  });

  it("scales down with fractional cells when the grid has more cells than pixels", () => {
    const layout = computeLayout(2048, 1024, 512, 512, 1);
    expect(layout.cellSize).toBe(0.25);
    expect([layout.offsetX, layout.offsetY]).toEqual([0, 128]);
  });

  it("never collapses to an empty canvas", () => {
    const layout = computeLayout(32, 32, 0, 0, 1);
    expect(layout.pixelWidth).toBeGreaterThanOrEqual(1);
    expect(layout.pixelHeight).toBeGreaterThanOrEqual(1);
    expect(layout.cellSize).toBeGreaterThan(0);
  });

  it("shows grid lines only for cells of at least 6 CSS pixels", () => {
    expect(showsGridLines(computeLayout(10, 10, 60, 60, 1))).toBe(true);
    expect(showsGridLines(computeLayout(10, 10, 59, 59, 1))).toBe(false);
    // 10 device px on a 2× screen is only 5 CSS px.
    expect(showsGridLines(computeLayout(10, 10, 50, 50, 2))).toBe(false);
  });
});

describe("zoomed views", () => {
  // A 100×100 grid in 500×500 CSS px: 5 px cells when it fits.
  const fit = computeLayout(100, 100, 500, 500, 1);

  it("multiply the cell size and center on the requested cell", () => {
    const layout = computeLayout(100, 100, 500, 500, 1, { zoom: 4, centerX: 30, centerY: 60 });
    expect(layout.cellSize).toBe(20);
    // Cell (30, 60) is at the canvas center (250, 250): 250 - 30 × 20 = -350.
    expect([layout.offsetX, layout.offsetY]).toEqual([-350, -950]);
    expect(visibleCells(layout)).toEqual({ x0: 17, y0: 47, x1: 43, y1: 73 });
  });

  it("keep the zoom between 1 and the largest cell size", () => {
    expect(fit.maxZoom).toBe(96 / 5);
    expect(
      computeLayout(100, 100, 500, 500, 1, { zoom: 0.2, centerX: 0, centerY: 0 }).view,
    ).toEqual({ zoom: 1, centerX: 50, centerY: 50 });
    expect(
      computeLayout(100, 100, 500, 500, 1, { zoom: 1000, centerX: 50, centerY: 50 }).cellSize,
    ).toBe(96);
  });

  it("never pan past the grid's edges", () => {
    // At zoom 4, 25 cells are visible on each axis, so the center stays within 12.5–87.5.
    const corner = computeLayout(100, 100, 500, 500, 1, { zoom: 4, centerX: -10, centerY: 500 });
    expect(corner.view).toMatchObject({ centerX: 12.5, centerY: 87.5 });
    expect([corner.offsetX, corner.offsetY]).toEqual([0, -1500]);
    expect(visibleCells(corner)).toEqual({ x0: 0, y0: 75, x1: 25, y1: 100 });
  });

  it("keep the point under the cursor in place when zooming", () => {
    // The pointer at (100, 400) CSS px is over cell (20, 80) when the grid fits.
    const zoomed = computeLayout(100, 100, 500, 500, 1, zoomView(fit, 2, 100, 400));
    expect(zoomed.cellSize).toBe(10);
    expect(cellAtPoint(zoomed, 100, 400)).toEqual({ x: 20, y: 80 });
    expect(cellAtPoint(zoomed, 109.9, 409.9)).toEqual({ x: 20, y: 80 });
    expect(cellAtPoint(zoomed, 110, 400)).toEqual({ x: 21, y: 80 });
    // And back out: the whole grid again.
    expect(zoomView(zoomed, 1 / 2).zoom).toBe(1);
  });

  it("zoom around the center by default, and stop at the limits without moving", () => {
    const view = zoomView(fit, 2);
    expect(view).toEqual({ zoom: 2, centerX: 50, centerY: 50 });
    const max = computeLayout(100, 100, 500, 500, 1, { zoom: 1000, centerX: 30, centerY: 30 });
    expect(zoomView(max, 2, 0, 0)).toBe(max.view);
  });

  it("pan so the content follows the pointer", () => {
    const zoomed = computeLayout(100, 100, 500, 500, 1, { zoom: 2, centerX: 50, centerY: 50 });
    // Dragging 30 px right and 10 px up with 10 px cells moves the view 3 cells left, 1 down.
    expect(panView(zoomed, 30, -10)).toEqual({ zoom: 2, centerX: 47, centerY: 51 });
  });

  it("count device pixels when zooming on high-density screens", () => {
    const fit2x = computeLayout(100, 100, 250, 250, 2); // 500 device px: 5 px cells
    const zoomed = computeLayout(100, 100, 250, 250, 2, zoomView(fit2x, 2, 50, 200));
    expect(cellAtPoint(fit2x, 50, 200)).toEqual({ x: 20, y: 80 });
    expect(cellAtPoint(zoomed, 50, 200)).toEqual({ x: 20, y: 80 });
  });
});

describe("cellAtPoint", () => {
  // 10 px cells: a 40×20 grid centered in a 40×40 canvas, 10 px from the top.
  const layout = computeLayout(4, 2, 40, 40, 1);

  it("maps points to cells, edges included", () => {
    expect(cellAtPoint(layout, 0, 10)).toEqual({ x: 0, y: 0 });
    expect(cellAtPoint(layout, 9.99, 20)).toEqual({ x: 0, y: 1 });
    expect(cellAtPoint(layout, 39.9, 29.9)).toEqual({ x: 3, y: 1 });
  });

  it("returns null outside the grid", () => {
    expect(cellAtPoint(layout, -0.1, 15)).toBeNull();
    expect(cellAtPoint(layout, 40, 15)).toBeNull();
    expect(cellAtPoint(layout, 5, 9.9)).toBeNull(); // above the grid, still on the canvas
    expect(cellAtPoint(layout, 5, 30)).toBeNull();
    expect(cellAtPoint(layout, Number.NaN, 15)).toBeNull();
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
