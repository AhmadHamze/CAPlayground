import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, loadSettings, parseSettings, saveSettings } from "./playground/settings";
import { createStore } from "./store";

describe("createStore", () => {
  it("merges changes and notifies subscribers", () => {
    const store = createStore({ a: 1, b: "x" });
    const seen: number[] = [];
    const unsubscribe = store.subscribe(() => seen.push(store.get().a));
    store.set({ a: 2 });
    expect(store.get()).toEqual({ a: 2, b: "x" });
    unsubscribe();
    store.set({ a: 3 });
    expect(seen).toEqual([2]);
  });

  it("does nothing when no field changes, so React doesn't re-render", () => {
    const store = createStore({ a: 1 });
    const before = store.get();
    let calls = 0;
    store.subscribe(() => calls++);
    store.set({ a: 1 });
    expect(calls).toBe(0);
    expect(store.get()).toBe(before);
  });
});

/** An in-memory Storage; `broken` makes every call throw like disabled storage does. */
function memoryStorage(broken = false): Storage {
  const items = new Map<string, string>();
  const guard = () => {
    if (broken) throw new Error("storage disabled");
  };
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (key) => {
      guard();
      return items.get(key) ?? null;
    },
    setItem: (key, value) => {
      guard();
      items.set(key, value);
    },
    removeItem: (key) => void items.delete(key),
  };
}

describe("playground settings", () => {
  it("keep valid fields and replace invalid ones with defaults", () => {
    const parsed = parseSettings({
      speed: 60,
      width: 300,
      height: 0, // too small
      boundary: "reflect", // not supported yet
      rule: "B36/S23",
      density: 1.5, // out of range
      extra: true,
    });
    expect(parsed).toEqual({
      ...DEFAULT_SETTINGS,
      speed: 60,
      width: 300,
      rule: "B36/S23",
    });
    expect(parseSettings("nonsense")).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ speed: "max", width: 2048, height: 2049 })).toMatchObject({
      speed: "max",
      width: 2048,
      height: DEFAULT_SETTINGS.height,
    });
    for (const boundary of ["dead", "wrap", "clamp"] as const) {
      expect(parseSettings({ boundary }).boundary).toBe(boundary);
    }
  });

  it("round-trip through storage", () => {
    const storage = memoryStorage();
    const settings = { ...DEFAULT_SETTINGS, boundary: "dead" as const, width: 64 };
    saveSettings(storage, settings);
    expect(loadSettings(storage)).toEqual(settings);
  });

  it("fall back to defaults when storage is missing, broken or holds bad JSON", () => {
    expect(loadSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    const broken = memoryStorage(true);
    expect(loadSettings(broken)).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings(broken, DEFAULT_SETTINGS)).not.toThrow();
    const storage = memoryStorage();
    storage.setItem("caplayground.playground2d.settings.v1", "{not json");
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
  });
});
