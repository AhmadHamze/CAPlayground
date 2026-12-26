// Pure geometry for drawing a grid on a canvas: how big a cell is, where the grid sits on the
// canvas, which part of it is visible, and which cell a point falls in. No DOM access, so it is
// unit-tested in Node.

/** What part of the grid is shown: a zoom factor and the point at the center of the canvas.
 * Independent of pixel sizes, so it survives window resizes and moves between screens. */
export interface View {
  /** 1 shows the whole grid; 2 shows cells twice as big; never below 1. */
  zoom: number;
  /** The point at the center of the canvas, in cells (fractions allowed). */
  centerX: number;
  centerY: number;
}

/** The view that fits the whole grid. */
export function fitView(width: number, height: number): View {
  return { zoom: 1, centerX: width / 2, centerY: height / 2 };
}

/** How a `width × height` grid is drawn. Sizes in "device" pixels are real screen pixels;
 * CSS pixels are those multiplied by `devicePixelRatio` (2 on most high-density screens). */
export interface GridLayout {
  /** Grid size in cells. */
  width: number;
  height: number;
  devicePixelRatio: number;
  /** Side of one cell in device pixels: usually a whole number (so every cell is exactly as
   * wide as every other); a fraction for small cells where rounding down would waste much of
   * the space, and when the grid has more cells than pixels and is drawn scaled down. */
  cellSize: number;
  /** Side of a cell when the whole grid fits (zoom 1), in device pixels. */
  fitCellSize: number;
  /** The view actually shown: the requested one, with its zoom and center kept in range. */
  view: View;
  /** The largest zoom allowed for this grid and canvas. */
  maxZoom: number;
  /** Where the grid's top-left corner is drawn, in device pixels from the canvas's top-left.
   * Whole numbers, so whole-pixel cells line up with screen pixels. Negative when zoomed in. */
  offsetX: number;
  offsetY: number;
  /** Canvas size in device pixels (the canvas's `width` / `height` attributes). The canvas
   * fills the whole available area; the grid may cover only part of it. */
  pixelWidth: number;
  pixelHeight: number;
  /** Canvas size in CSS pixels (its `style.width` / `style.height`). */
  cssWidth: number;
  cssHeight: number;
}

/** Whole-pixel cells are used only if they fill at least this fraction of the space that
 * exact (fractional) cells would. */
export const MIN_WHOLE_PIXEL_FILL = 0.8;

/** Zooming stops when a cell is this many CSS pixels wide (unless the grid fits with bigger
 * cells already, as tiny grids do). */
export const MAX_CELL_CSS = 96;

/** Lays out a grid on a canvas that fills an area of `availableWidth × availableHeight` CSS
 * pixels, showing `view` (by default, the whole grid). */
export function computeLayout(
  width: number,
  height: number,
  availableWidth: number,
  availableHeight: number,
  devicePixelRatio: number,
  view: View = fitView(width, height),
): GridLayout {
  const ratio = devicePixelRatio > 0 ? devicePixelRatio : 1;
  const pixelWidth = Math.max(1, Math.round(Math.max(availableWidth, 0) * ratio));
  const pixelHeight = Math.max(1, Math.round(Math.max(availableHeight, 0) * ratio));

  const fit = Math.min(pixelWidth / width, pixelHeight / height);
  const fitCellSize = roundCellSize(fit, width, height);
  const maxZoom = Math.max(1, (MAX_CELL_CSS * ratio) / fitCellSize);
  const zoom = Number.isFinite(view.zoom) ? Math.min(Math.max(view.zoom, 1), maxZoom) : 1;
  const cellSize = zoom === 1 ? fitCellSize : roundCellSize(fitCellSize * zoom, width, height);

  // Keep the grid in view: on an axis where it is smaller than the canvas it is centered; on
  // an axis where it is bigger, the center stays far enough from the edges that no empty space
  // shows beyond them.
  const centerX = clampCenter(view.centerX, width, pixelWidth / cellSize);
  const centerY = clampCenter(view.centerY, height, pixelHeight / cellSize);
  return {
    width,
    height,
    devicePixelRatio: ratio,
    cellSize,
    fitCellSize,
    view: { zoom, centerX, centerY },
    maxZoom,
    offsetX: Math.round(pixelWidth / 2 - centerX * cellSize),
    offsetY: Math.round(pixelHeight / 2 - centerY * cellSize),
    pixelWidth,
    pixelHeight,
    cssWidth: pixelWidth / ratio,
    cssHeight: pixelHeight / ratio,
  };
}

/** Rounding down to whole pixels avoids cells of uneven width (a 7.4 px cell would be drawn 7 px
 * wide in some columns and 8 px in others, which shows as stripes, especially along grid lines).
 * But rounding 1.84 px down to 1 px would lose almost half the size, so whole pixels are used
 * only when they keep most of it. That gives up whole pixels only for cells under 4 px (where
 * 1-pixel differences are least visible, and grid lines are never drawn). Never let the grid
 * vanish entirely. */
function roundCellSize(exact: number, width: number, height: number): number {
  const whole = Math.floor(exact);
  return whole >= 1 && whole / exact >= MIN_WHOLE_PIXEL_FILL
    ? whole
    : Math.max(exact, 1 / Math.max(width, height));
}

/** A center coordinate along an axis of `cells` cells, of which `visibleCells` fit on screen. */
function clampCenter(center: number, cells: number, visibleCells: number): number {
  if (visibleCells >= cells || !Number.isFinite(center)) return cells / 2;
  const half = visibleCells / 2;
  return Math.min(Math.max(center, half), cells - half);
}

/** The view after zooming by `factor` (2 = cells twice as big) around a point given in CSS pixels
 * from the canvas's top-left corner (by default its center): the point under the cursor stays
 * where it is. */
export function zoomView(
  layout: GridLayout,
  factor: number,
  x = layout.cssWidth / 2,
  y = layout.cssHeight / 2,
): View {
  const { view, cellSize, devicePixelRatio: ratio } = layout;
  const zoom = Math.min(Math.max(view.zoom * factor, 1), layout.maxZoom);
  if (zoom === view.zoom) return view; // already at the limit: don't drift
  // The point in cells (fractions allowed), and its distance from the canvas center in pixels.
  const pointX = (x * ratio - layout.offsetX) / cellSize;
  const pointY = (y * ratio - layout.offsetY) / cellSize;
  const fromCenterX = x * ratio - layout.pixelWidth / 2;
  const fromCenterY = y * ratio - layout.pixelHeight / 2;
  // The cell size at the new zoom, before rounding; close enough to keep the point in place.
  const newCellSize = layout.fitCellSize * zoom;
  return {
    zoom,
    centerX: pointX - fromCenterX / newCellSize,
    centerY: pointY - fromCenterY / newCellSize,
  };
}

/** The view after dragging the grid by `(dx, dy)` CSS pixels: the content follows the pointer. */
export function panView(layout: GridLayout, dx: number, dy: number): View {
  const { view, cellSize, devicePixelRatio: ratio } = layout;
  return {
    zoom: view.zoom,
    centerX: view.centerX - (dx * ratio) / cellSize,
    centerY: view.centerY - (dy * ratio) / cellSize,
  };
}

/** The range of cells that are at least partly on the canvas: columns `x0 ≤ x < x1`, rows
 * `y0 ≤ y < y1`. Drawing only these keeps a zoomed-in frame as cheap as a fitted one. */
export function visibleCells(layout: GridLayout): {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
} {
  const { cellSize, offsetX, offsetY, width, height } = layout;
  return {
    x0: Math.max(0, Math.floor(-offsetX / cellSize)),
    y0: Math.max(0, Math.floor(-offsetY / cellSize)),
    x1: Math.min(width, Math.ceil((layout.pixelWidth - offsetX) / cellSize)),
    y1: Math.min(height, Math.ceil((layout.pixelHeight - offsetY) / cellSize)),
  };
}

/** The cell under a point given in CSS pixels relative to the canvas's top-left corner, or
 * null if the point is outside the grid. This is the one place pointer positions become cells
 * (hexagonal cells will need a different version later). */
export function cellAtPoint(
  layout: GridLayout,
  x: number,
  y: number,
): { x: number; y: number } | null {
  const ratio = layout.devicePixelRatio;
  const cellX = Math.floor((x * ratio - layout.offsetX) / layout.cellSize);
  const cellY = Math.floor((y * ratio - layout.offsetY) / layout.cellSize);
  // Written so that NaN (which fails every comparison) also gives null.
  if (!(cellX >= 0 && cellY >= 0 && cellX < layout.width && cellY < layout.height)) return null;
  return { x: cellX, y: cellY };
}

/** Grid lines are drawn only when cells are at least this many CSS pixels wide. */
export const GRID_LINE_MIN_CSS_CELL = 6;

export function showsGridLines(layout: GridLayout): boolean {
  return layout.cellSize / layout.devicePixelRatio >= GRID_LINE_MIN_CSS_CELL;
}
