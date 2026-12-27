// A deliberately naive Life-like stepper, used ONLY by tests (to check the Rust engine
// against) and benchmarks (as the plain-TypeScript baseline). Never shipped, never optimized.
//
// It shares no logic with the engine on purpose: no halo, no lookup table, no rule parser
// beyond reading the canonical "B.../S..." form. Every neighbor is found with explicit bounds
// checks or modulo arithmetic, so it is easy to convince yourself it is correct.

import type { BoundaryKind } from "../types";

export interface ReferenceRule {
  birth: ReadonlySet<number>;
  survival: ReadonlySet<number>;
  /** Count only the 4 neighbors sharing an edge (a "V" rule) instead of all 8. */
  edgesOnly: boolean;
}

/** Reads a canonical B/S rule such as "B36/S23" or "B13/S13V" (as the engine reports it). */
export function parseCanonicalRule(rule: string): ReferenceRule {
  const match = /^B(\d*)\/S(\d*)(V?)$/.exec(rule);
  if (!match) throw new Error(`reference stepper only reads canonical B/S rules, got "${rule}"`);
  const digits = (text: string | undefined) => new Set([...(text ?? "")].map(Number));
  return { birth: digits(match[1]), survival: digits(match[2]), edgesOnly: match[3] === "V" };
}

/** Returns the next generation of a row-major `width × height` grid. */
export function referenceStep(
  cells: Uint8Array,
  width: number,
  height: number,
  boundary: BoundaryKind,
  rule: ReferenceRule,
): Uint8Array {
  const next = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let live = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (rule.edgesOnly && dx !== 0 && dy !== 0) continue; // a diagonal
          let nx = x + dx;
          let ny = y + dy;
          if (boundary === "wrap") {
            nx = (nx + width) % width;
            ny = (ny + height) % height;
          } else if (boundary === "clamp") {
            // Beyond the edge, read the nearest cell inside the grid.
            nx = Math.min(Math.max(nx, 0), width - 1);
            ny = Math.min(Math.max(ny, 0), height - 1);
          } else if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
            continue; // beyond a dead edge
          }
          if (cells[ny * width + nx] === 1) live++;
        }
      }
      const state = cells[y * width + x];
      const alive = state === 1 ? rule.survival.has(live) : state === 0 && rule.birth.has(live);
      next[y * width + x] = alive ? 1 : 0;
    }
  }
  return next;
}
