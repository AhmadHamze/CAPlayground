// Draws engine cells onto a <canvas> with Canvas 2D.
//
// Each frame: write one pixel per cell into an ImageData (via fillPixels), put it on a small
// offscreen canvas, then let drawImage scale the visible part of it up onto the visible canvas
// with smoothing off, so cells stay crisp squares. Grid lines are drawn on top when cells are
// big enough. The renderer also owns the view (zoom and pan), since only it knows the geometry.

import type { CellView } from "../engine/types";
import {
  cellAtPoint,
  computeLayout,
  fitView,
  type GridLayout,
  panView,
  showsGridLines,
  type View,
  visibleCells,
  zoomView,
} from "./layout";
import { buildPalette, fillPixels, type Palette, type Rgba } from "./pixels";

/** CSS color strings, e.g. "#1a1a1a" or "rgb(0 0 0)". */
export interface RendererColors {
  dead: string;
  alive: string;
  gridLine: string;
  /** The outline around the grid. */
  border: string;
}

export class CanvasRenderer {
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #offscreen: HTMLCanvasElement;
  readonly #offscreenContext: CanvasRenderingContext2D;
  #image: ImageData | undefined;
  #pixels: Uint32Array | undefined;
  #palette: Palette;
  #gridLine = "rgba(128, 128, 128, 0.3)";
  #border = "rgba(128, 128, 128, 0.5)";
  #available = { width: 0, height: 0, devicePixelRatio: 1 };
  #layout: GridLayout | undefined;
  /** Size of the grid last drawn; a new size resets the view. */
  #grid = { width: 0, height: 0 };
  #view: View | undefined;

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    this.#context = context2d(canvas);
    this.#offscreen = document.createElement("canvas");
    this.#offscreenContext = context2d(this.#offscreen);
    this.#palette = buildPalette({ r: 255, g: 255, b: 255, a: 255 }, { r: 0, g: 0, b: 0, a: 255 });
  }

  /** Sets the colors used from the next `draw` on. */
  setColors(colors: RendererColors): void {
    this.#palette = buildPalette(resolveColor(colors.dead), resolveColor(colors.alive));
    this.#gridLine = colors.gridLine;
    this.#border = colors.border;
  }

  /** Tells the renderer how much room it has, in CSS pixels. Takes effect on the next draw. */
  setAvailableSize(width: number, height: number, devicePixelRatio: number): void {
    this.#available = { width, height, devicePixelRatio };
    this.#layout = undefined;
  }

  draw(view: CellView): void {
    const layout = this.#ensureLayout(view.width, view.height);
    const { image, pixels } = this.#ensureImage(view.width, view.height);
    fillPixels(view, pixels, this.#palette);
    this.#offscreenContext.putImageData(image, 0, 0);

    const context = this.#context;
    // The canvas fills the whole area; around the grid it stays transparent, so the page's
    // background shows there.
    context.clearRect(0, 0, layout.pixelWidth, layout.pixelHeight);
    // Smoothing off keeps enlarged cells as sharp squares. When the grid has more cells than
    // the canvas has pixels, smoothing on averages neighboring cells instead of dropping them.
    context.imageSmoothingEnabled = layout.cellSize < 1;
    // Only the visible cells, as a whole-cell source rectangle, so each one is scaled exactly.
    const { x0, y0, x1, y1 } = visibleCells(layout);
    const { cellSize, offsetX, offsetY } = layout;
    if (x1 > x0 && y1 > y0) {
      context.drawImage(
        this.#offscreen,
        x0,
        y0,
        x1 - x0,
        y1 - y0,
        offsetX + x0 * cellSize,
        offsetY + y0 * cellSize,
        (x1 - x0) * cellSize,
        (y1 - y0) * cellSize,
      );
    }
    if (showsGridLines(layout)) this.#drawGridLines(layout);
    this.#drawBorder(layout);
  }

  /** How much bigger cells are than when the whole grid fits (1 before anything is drawn). */
  get zoom(): number {
    const layout = this.#currentLayout();
    return layout ? layout.cellSize / layout.fitCellSize : 1;
  }

  /** Zooms by `factor` around a pointer position (`clientX` / `clientY`), or around the
   * center of the canvas. Takes effect on the next draw. */
  zoomBy(factor: number, clientX?: number, clientY?: number): void {
    const layout = this.#currentLayout();
    if (!layout) return;
    if (clientX === undefined || clientY === undefined) {
      this.#setView(zoomView(layout, factor));
    } else {
      const rect = this.#canvas.getBoundingClientRect();
      this.#setView(zoomView(layout, factor, clientX - rect.left, clientY - rect.top));
    }
  }

  /** Moves the grid by `(dx, dy)` CSS pixels, following a drag. Takes effect on the next draw. */
  panBy(dx: number, dy: number): void {
    const layout = this.#currentLayout();
    if (layout) this.#setView(panView(layout, dx, dy));
  }

  /** Shows the whole grid again. Takes effect on the next draw. */
  fitView(): void {
    this.#setView(undefined);
  }

  /** The cell under a pointer position (`clientX` / `clientY` of a pointer event), or null. */
  cellAt(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!this.#layout) return null;
    const rect = this.#canvas.getBoundingClientRect();
    return cellAtPoint(this.#layout, clientX - rect.left, clientY - rect.top);
  }

  #setView(view: View | undefined): void {
    this.#view = view;
    this.#layout = undefined;
  }

  /** The layout for the grid last drawn, or undefined before the first draw. */
  #currentLayout(): GridLayout | undefined {
    const { width, height } = this.#grid;
    return width > 0 && height > 0 ? this.#ensureLayout(width, height) : undefined;
  }

  #ensureLayout(width: number, height: number): GridLayout {
    const current = this.#layout;
    if (current && current.width === width && current.height === height) return current;
    if (width !== this.#grid.width || height !== this.#grid.height) {
      this.#grid = { width, height };
      this.#view = undefined; // a different grid starts fully in view
    }
    const { width: availableWidth, height: availableHeight, devicePixelRatio } = this.#available;
    const layout = computeLayout(
      width,
      height,
      availableWidth,
      availableHeight,
      devicePixelRatio,
      this.#view ?? fitView(width, height),
    );
    // Remember the view as shown (zoom and center kept in range), so that panning past an
    // edge doesn't build up a distance that has to be dragged back first.
    if (this.#view) this.#view = layout.view;
    // Setting width/height clears the canvas, so only do it when the size really changes.
    if (this.#canvas.width !== layout.pixelWidth) this.#canvas.width = layout.pixelWidth;
    if (this.#canvas.height !== layout.pixelHeight) this.#canvas.height = layout.pixelHeight;
    this.#canvas.style.width = `${layout.cssWidth}px`;
    this.#canvas.style.height = `${layout.cssHeight}px`;
    this.#layout = layout;
    return layout;
  }

  #ensureImage(width: number, height: number): { image: ImageData; pixels: Uint32Array } {
    let image = this.#image;
    let pixels = this.#pixels;
    if (!image || !pixels || image.width !== width || image.height !== height) {
      image = new ImageData(width, height);
      pixels = new Uint32Array(image.data.buffer);
      this.#offscreen.width = width;
      this.#offscreen.height = height;
      this.#image = image;
      this.#pixels = pixels;
    }
    return { image, pixels };
  }

  #drawGridLines(layout: GridLayout): void {
    const context = this.#context;
    const { cellSize, offsetX, offsetY, width, height } = layout;
    const { x0, y0, x1, y1 } = visibleCells(layout);
    // From edge to edge of the visible part of the grid.
    const left = offsetX + x0 * cellSize;
    const right = offsetX + x1 * cellSize;
    const top = offsetY + y0 * cellSize;
    const bottom = offsetY + y1 * cellSize;
    context.beginPath();
    // Lines along the first pixel column/row of each cell; `+ 0.5` puts a 1-pixel line exactly
    // on a pixel instead of blurring it across two.
    for (let x = Math.max(x0, 1); x < Math.min(x1, width); x++) {
      context.moveTo(offsetX + x * cellSize + 0.5, top);
      context.lineTo(offsetX + x * cellSize + 0.5, bottom);
    }
    for (let y = Math.max(y0, 1); y < Math.min(y1, height); y++) {
      context.moveTo(left, offsetY + y * cellSize + 0.5);
      context.lineTo(right, offsetY + y * cellSize + 0.5);
    }
    context.strokeStyle = this.#gridLine;
    context.lineWidth = 1;
    context.stroke();
  }

  /** A 1-pixel outline just outside the grid, where it doesn't reach the canvas's edges. */
  #drawBorder(layout: GridLayout): void {
    const { cellSize, offsetX, offsetY, width, height } = layout;
    this.#context.strokeStyle = this.#border;
    this.#context.lineWidth = 1;
    this.#context.strokeRect(
      offsetX - 0.5,
      offsetY - 0.5,
      Math.round(width * cellSize) + 1,
      Math.round(height * cellSize) + 1,
    );
  }
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot draw on a canvas (no 2D context).");
  return context;
}

/** Turns any CSS color into RGBA bytes by letting a 1×1 canvas paint it. */
function resolveColor(color: string): Rgba {
  const probe = document.createElement("canvas");
  probe.width = 1;
  probe.height = 1;
  const context = context2d(probe);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = context.getImageData(0, 0, 1, 1).data;
  return { r, g, b, a };
}
