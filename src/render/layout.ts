// Pure geometry for drawing a grid on a canvas: how big a cell is, how big the canvas is, and
// which cell a point falls in. No DOM access, so it is unit-tested in Node.

/** How a `width × height` grid is drawn. Sizes in "device" pixels are real screen pixels;
 * CSS pixels are those multiplied by `devicePixelRatio` (2 on most high-density screens). */
export interface GridLayout {
  /** Grid size in cells. */
  width: number;
  height: number;
  /** Side of one cell in device pixels: a whole number when cells are at least one pixel
   * wide (so every cell is exactly as wide as every other), a fraction when the grid has more
   * cells than there are pixels and is drawn scaled down. */
  cellSize: number;
  /** Canvas size in device pixels (the canvas's `width` / `height` attributes). */
  pixelWidth: number;
  pixelHeight: number;
  /** Canvas size in CSS pixels (its `style.width` / `style.height`). */
  cssWidth: number;
  cssHeight: number;
}

/** Fits a grid into an available area of `availableWidth × availableHeight` CSS pixels. */
export function computeLayout(
  width: number,
  height: number,
  availableWidth: number,
  availableHeight: number,
  devicePixelRatio: number,
): GridLayout {
  const ratio = devicePixelRatio > 0 ? devicePixelRatio : 1;
  const fit = Math.min(
    (Math.max(availableWidth, 0) * ratio) / width,
    (Math.max(availableHeight, 0) * ratio) / height,
  );
  // Rounding down to whole pixels avoids cells of uneven width (a 3.4 px cell would be drawn
  // 3 px wide in some columns and 4 px in others, which shows as stripes). Below one pixel per
  // cell there is no such choice, so keep the exact fit; never let the canvas vanish entirely.
  const cellSize = fit >= 1 ? Math.floor(fit) : Math.max(fit, 1 / Math.max(width, height));
  const pixelWidth = Math.max(1, Math.round(cellSize * width));
  const pixelHeight = Math.max(1, Math.round(cellSize * height));
  return {
    width,
    height,
    cellSize,
    pixelWidth,
    pixelHeight,
    cssWidth: pixelWidth / ratio,
    cssHeight: pixelHeight / ratio,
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
  if (!(x >= 0 && y >= 0 && x < layout.cssWidth && y < layout.cssHeight)) return null;
  // Proportions rather than cellSize, so it stays exact for scaled-down grids too.
  const cellX = Math.floor((x / layout.cssWidth) * layout.width);
  const cellY = Math.floor((y / layout.cssHeight) * layout.height);
  return { x: Math.min(cellX, layout.width - 1), y: Math.min(cellY, layout.height - 1) };
}

/** Grid lines are drawn only when cells are at least this many CSS pixels wide. */
export const GRID_LINE_MIN_CSS_CELL = 6;

export function showsGridLines(layout: GridLayout, devicePixelRatio: number): boolean {
  return layout.cellSize / (devicePixelRatio > 0 ? devicePixelRatio : 1) >= GRID_LINE_MIN_CSS_CELL;
}
