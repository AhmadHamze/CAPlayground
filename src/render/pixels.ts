// Turning cell states into pixel colors. No DOM access, so it is unit-tested in Node.

import type { CellView } from "../engine/types";

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** A color for every possible state (0–255), packed so that one 32-bit write sets one RGBA
 * pixel of an `ImageData`. */
export type Palette = Uint32Array;

/** Builds a palette: state 0 gets `dead`, every other state gets `alive` (phase 2 has only
 * states 0 and 1; multi-state colors come with multi-state rules).
 *
 * The bytes are written one by one in R, G, B, A order through a byte view of the same memory,
 * which is exactly the order `ImageData` stores them in. That way the code is correct whatever
 * the machine's byte order is, without having to detect it. */
export function buildPalette(dead: Rgba, alive: Rgba): Palette {
  const palette = new Uint32Array(256);
  const bytes = new Uint8Array(palette.buffer);
  for (let state = 0; state < 256; state++) {
    const color = state === 0 ? dead : alive;
    bytes.set([color.r, color.g, color.b, color.a], state * 4);
  }
  return palette;
}

/** Writes one pixel per cell into `pixels` (a 32-bit view of an `ImageData` of exactly
 * `view.width × view.height`), reading the cells straight from engine memory. */
export function fillPixels(view: CellView, pixels: Uint32Array, palette: Palette): void {
  const { data, offset, stride, width, height } = view;
  for (let y = 0; y < height; y++) {
    const rowStart = offset + y * stride;
    const outStart = y * width;
    for (let x = 0; x < width; x++) {
      // `?? 0` only satisfies the type checker: indexes are in range by construction.
      pixels[outStart + x] = palette[data[rowStart + x] ?? 0] ?? 0;
    }
  }
}
