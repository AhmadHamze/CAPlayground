// Playground settings: their types, defaults, validation, and saving to localStorage.

import type { BoundaryKind } from "../../engine/types";

export const SPEEDS = [1, 5, 10, 30, 60, "max"] as const;
/** Steps per second, or as many as the machine manages. */
export type Speed = (typeof SPEEDS)[number];

/** Largest side the playground offers until zoom and pan arrive (phase 5). */
export const MAX_SIDE = 2048;

export interface PlaygroundSettings {
  speed: Speed;
  width: number;
  height: number;
  boundary: BoundaryKind;
  /** Canonical rule text, e.g. "B3/S23". */
  rule: string;
  /** Fraction of cells made alive by Randomize, 0 to 1. */
  density: number;
}

export const DEFAULT_SETTINGS: PlaygroundSettings = {
  speed: 30,
  width: 128,
  height: 128,
  boundary: "wrap",
  rule: "B3/S23",
  density: 0.3,
};

const STORAGE_KEY = "caplayground.playground2d.settings.v1";

export function isSpeed(value: unknown): value is Speed {
  return SPEEDS.some((speed) => speed === value);
}

const BOUNDARIES: readonly BoundaryKind[] = ["dead", "wrap", "clamp"];

function isBoundary(value: unknown): value is BoundaryKind {
  return BOUNDARIES.some((boundary) => boundary === value);
}

export function isValidSide(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_SIDE;
}

/** Builds settings from untrusted data (e.g. what localStorage held), field by field: anything
 * missing or invalid falls back to its default, so a corrupt or outdated entry never breaks
 * the page. The rule is only checked for shape here; the engine validates it for real. */
export function parseSettings(data: unknown): PlaygroundSettings {
  const source = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  const d = DEFAULT_SETTINGS;
  const { speed, width, height, boundary, rule, density } = source;
  return {
    speed: isSpeed(speed) ? speed : d.speed,
    width: isValidSide(width) ? width : d.width,
    height: isValidSide(height) ? height : d.height,
    boundary: isBoundary(boundary) ? boundary : d.boundary,
    rule: typeof rule === "string" && rule.length > 0 && rule.length <= 100 ? rule : d.rule,
    density: typeof density === "number" && density >= 0 && density <= 1 ? density : d.density,
  };
}

/** The browser's localStorage, or undefined where it is unavailable. Reading the property
 * itself can throw (e.g. when storage is disabled for the site). */
export function browserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function loadSettings(storage: Storage | undefined): PlaygroundSettings {
  try {
    const text = storage?.getItem(STORAGE_KEY);
    return parseSettings(text ? JSON.parse(text) : undefined);
  } catch {
    // Unreadable storage or invalid JSON: start from the defaults.
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(storage: Storage | undefined, settings: PlaygroundSettings): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Full or disabled storage (e.g. some private browsing modes): settings just aren't kept.
  }
}
