// Draws engine cells onto a <canvas> with Canvas 2D.
//
// Each frame: write one pixel per cell into an ImageData (via fillPixels), put it on a small
// offscreen canvas, then let drawImage scale that up onto the visible canvas with smoothing
// off, so cells stay crisp squares. Grid lines are drawn on top when cells are big enough.

import type { CellView } from "../engine/types";
import { cellAtPoint, computeLayout, type GridLayout, showsGridLines } from "./layout";
import { buildPalette, fillPixels, type Palette, type Rgba } from "./pixels";

/** CSS color strings, e.g. "#1a1a1a" or "rgb(0 0 0)". */
export interface RendererColors {
  dead: string;
  alive: string;
  gridLine: string;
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
  #available = { width: 0, height: 0, devicePixelRatio: 1 };
  #layout: GridLayout | undefined;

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
    // Smoothing off keeps enlarged cells as sharp squares. When the grid has more cells than
    // the canvas has pixels, smoothing on averages neighboring cells instead of dropping them.
    context.imageSmoothingEnabled = layout.cellSize < 1;
    context.drawImage(this.#offscreen, 0, 0, layout.pixelWidth, layout.pixelHeight);
    if (showsGridLines(layout, this.#available.devicePixelRatio)) this.#drawGridLines(layout);
  }

  /** The cell under a pointer position (`clientX` / `clientY` of a pointer event), or null. */
  cellAt(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!this.#layout) return null;
    const rect = this.#canvas.getBoundingClientRect();
    return cellAtPoint(this.#layout, clientX - rect.left, clientY - rect.top);
  }

  #ensureLayout(width: number, height: number): GridLayout {
    const current = this.#layout;
    if (current && current.width === width && current.height === height) return current;
    const { width: availableWidth, height: availableHeight, devicePixelRatio } = this.#available;
    const layout = computeLayout(width, height, availableWidth, availableHeight, devicePixelRatio);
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
    const { cellSize, width, height, pixelWidth, pixelHeight } = layout;
    context.beginPath();
    // Lines along the first pixel column/row of each cell; `+ 0.5` puts a 1-pixel line exactly
    // on a pixel instead of blurring it across two.
    for (let x = 1; x < width; x++) {
      context.moveTo(x * cellSize + 0.5, 0);
      context.lineTo(x * cellSize + 0.5, pixelHeight);
    }
    for (let y = 1; y < height; y++) {
      context.moveTo(0, y * cellSize + 0.5);
      context.lineTo(pixelWidth, y * cellSize + 0.5);
    }
    context.strokeStyle = this.#gridLine;
    context.lineWidth = 1;
    context.stroke();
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
