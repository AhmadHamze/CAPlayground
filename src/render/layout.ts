// Pure geometry for drawing a grid on a canvas: how big a cell is, how big the canvas is, and
// which cell a point falls in. No DOM access, so it is unit-tested in Node.

/** How a `width × height` grid is drawn. Sizes in "device" pixels are real screen pixels;
 * CSS pixels are those multiplied by `devicePixelRatio` (2 on most high-density screens). */
export interface GridLayout {
  /** Grid size in cells. */
  width: number;
  height: number;
  /** Side of one cell in device pixels: usually a whole number (so every cell is exactly as
   * wide as every other); a fraction for small cells where rounding down would waste much of
   * the space, and when the grid has more cells than pixels and is drawn scaled down. */
  cellSize: number;
  /** Canvas size in device pixels (the canvas's `width` / `height` attributes). */
  pixelWidth: number;
  pixelHeight: number;
  /** Canvas size in CSS pixels (its `style.width` / `style.height`). */
  cssWidth: number;
  cssHeight: number;
}

/** Whole-pixel cells are used only if they fill at least this fraction of the space that
 * exact (fractional) cells would. */
export const MIN_WHOLE_PIXEL_FILL = 0.8;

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
  // Rounding down to whole pixels avoids cells of uneven width (a 7.4 px cell would be drawn
  // 7 px wide in some columns and 8 px in others, which shows as stripes, especially along
  // grid lines). But rounding 1.84 px down to 1 px would leave the grid at half the size it
  // could be, so whole pixels are used only when they keep most of the room. That gives up
  // whole pixels only for cells under 4 px (where 1-pixel differences are least visible, and
  // grid lines are never drawn). Never let the canvas vanish entirely.
  const whole = Math.floor(fit);
  const cellSize =
    whole >= 1 && whole / fit >= MIN_WHOLE_PIXEL_FILL
      ? whole
      : Math.max(fit, 1 / Math.max(width, height));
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
