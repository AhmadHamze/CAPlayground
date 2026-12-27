import { beforeAll, describe, expect, it } from "vitest";
import { checkAbiVersion, EXPECTED_ABI_VERSION } from "./raw";
import { loadEngineForTests } from "./testing/load-node";
import {
  type Engine,
  type EngineConfig,
  EngineError,
  type EngineModule,
  type Pattern,
} from "./types";

let module: EngineModule;
beforeAll(async () => {
  module = await loadEngineForTests();
});

const LIFE: EngineConfig = { width: 5, height: 5, rule: "B3/S23", boundary: "dead" };

/** Live cells as "x,y" strings, row by row. */
function live(engine: Engine): string[] {
  const result: string[] = [];
  for (let y = 0; y < engine.height; y++) {
    for (let x = 0; x < engine.width; x++) {
      if (engine.getCell(x, y) !== 0) result.push(`${x},${y}`);
    }
  }
  return result;
}

const GLIDER: Pattern = { width: 3, height: 3, cells: Uint8Array.of(0, 1, 0, 0, 0, 1, 1, 1, 1) };

describe("loading", () => {
  it("reports the ABI version this wrapper expects", () => {
    expect(module.abiVersion).toBe(EXPECTED_ABI_VERSION);
  });

  it("rejects a module built for a different ABI version", () => {
    expect(() => checkAbiVersion(EXPECTED_ABI_VERSION + 1)).toThrow(/pnpm build:wasm/);
  });
});

describe("creating engines", () => {
  it("starts empty at generation 0 with the canonical rule", () => {
    const engine = module.createEngine({ ...LIFE, rule: "23/3", boundary: "wrap" });
    expect([engine.width, engine.height, engine.generation]).toEqual([5, 5, 0]);
    expect(engine.rule).toBe("B3/S23");
    expect(engine.boundary).toBe("wrap");
    expect(engine.topology).toBe("square-moore");
    expect(engine.population()).toBe(0);
    engine.dispose();
  });

  it("explains invalid configurations", () => {
    expect(() => module.createEngine({ ...LIFE, rule: "B9/S" })).toThrow(EngineError);
    expect(() => module.createEngine({ ...LIFE, rule: "B9/S" })).toThrow(/possible neighbor count/);
    expect(() => module.createEngine({ ...LIFE, width: 0 })).toThrow(/invalid/);
    expect(() => module.createEngine({ ...LIFE, width: 2.5 })).toThrow(RangeError);
  });
});

describe("an engine", () => {
  it("steps a blinker and counts generations", () => {
    const engine = module.createEngine(LIFE);
    for (const x of [1, 2, 3]) engine.setCell(x, 2, 1);
    engine.step();
    expect(live(engine)).toEqual(["2,1", "2,2", "2,3"]);
    engine.step(3);
    expect(engine.generation).toBe(4);
    // Period 2: after an even number of generations it is horizontal again.
    expect(live(engine)).toEqual(["1,2", "2,2", "3,2"]);
    engine.dispose();
  });

  it("switches boundary: a lone corner cell survives only under clamp", () => {
    const engine = module.createEngine(LIFE);
    engine.setCell(0, 0, 1);
    engine.setBoundary("clamp");
    expect(engine.boundary).toBe("clamp");
    expect(engine.serialize().boundary).toBe("clamp");
    // The three cells beyond the corner copy it: 3 live neighbors, so it survives.
    engine.step(2);
    expect(live(engine)).toEqual(["0,0"]);
    engine.setBoundary("dead");
    engine.step();
    expect(engine.population()).toBe(0);
    engine.dispose();
  });

  it("takes its topology from the rule, and restores it", () => {
    const engine = module.createEngine(LIFE);
    engine.setCell(2, 2, 1);
    expect(engine.setRule("b13/s13v")).toEqual({ ok: true });
    expect([engine.rule, engine.topology]).toEqual(["B13/S13V", "square-von-neumann"]);
    engine.step();
    expect(live(engine)).toEqual(["2,1", "1,2", "3,2", "2,3"]);
    const restored = module.restoreEngine(engine.serialize());
    expect(restored.serialize()).toEqual(engine.serialize());
    restored.dispose();
    engine.dispose();
  });

  it("keeps the old rule when a new one is invalid, with a readable reason", () => {
    const engine = module.createEngine(LIFE);
    expect(engine.setRule("B3/S2x")).toEqual({
      ok: false,
      error: expect.stringContaining("unexpected 'x' at position 6"),
    });
    expect(engine.rule).toBe("B3/S23");
    expect(engine.setRule("b36/s23")).toEqual({ ok: true });
    expect(engine.rule).toBe("B36/S23");
    // Non-ASCII text crosses the boundary as UTF-8 and comes back intact in the message.
    const result = engine.setRule("B3/S23é");
    expect(result.ok ? "" : result.error).toContain("'é'");
    engine.dispose();
  });

  it("validates cell coordinates and states", () => {
    const engine = module.createEngine(LIFE);
    engine.toggleCell(0, 0);
    expect(engine.getCell(0, 0)).toBe(1);
    engine.toggleCell(0, 0);
    expect(engine.getCell(0, 0)).toBe(0);
    expect(() => engine.getCell(5, 0)).toThrow(RangeError);
    expect(() => engine.getCell(-1, 0)).toThrow(RangeError);
    expect(() => engine.setCell(1.5, 0, 1)).toThrow(RangeError);
    expect(() => engine.setCell(0, 0, 256)).toThrow(/0 to 255/);
    expect(() => engine.toggleCell(0, 9)).toThrow(EngineError);
    engine.dispose();
  });

  it("randomizes reproducibly and rejects invalid densities", () => {
    const a = module.createEngine({ ...LIFE, width: 40, height: 40 });
    const b = module.createEngine({ ...LIFE, width: 40, height: 40 });
    a.randomize(0.3, 1234);
    b.randomize(0.3, 1234);
    expect(a.serialize().cells).toEqual(b.serialize().cells);
    expect(a.population()).toBeGreaterThan(300);
    expect(a.population()).toBeLessThan(660);
    expect(() => a.randomize(1.5, 1)).toThrow(/density/);
    expect(() => a.randomize(Number.NaN, 1)).toThrow(/density/);
    a.dispose();
    b.dispose();
  });

  it("stamps with transforms, overwriting the rectangle and wrapping around edges", () => {
    const engine = module.createEngine(LIFE);
    engine.randomize(1, 0);
    engine.stamp(GLIDER, 0, 0);
    expect(engine.population()).toBe(25 - 9 + 5);
    engine.clear();
    // Turned a quarter clockwise, the glider is o.. / o.o / oo. with live cells (0,0) (0,1)
    // (2,1) (0,2) (1,2). Placed at (4, 4) and wrapped modulo 5: (4,4) (4,0) (1,0) (4,1) (0,1).
    engine.stamp(GLIDER, 4, 4, { rotation: 1, flip: false });
    expect(live(engine).sort()).toEqual(["0,1", "1,0", "4,0", "4,1", "4,4"]);
    expect(() => engine.stamp({ width: 6, height: 1, cells: new Uint8Array(6) }, 0, 0)).toThrow(
      /doesn't fit/,
    );
    expect(() => engine.stamp({ width: 2, height: 2, cells: new Uint8Array(3) }, 0, 0)).toThrow(
      /needs 4 cells/,
    );
    engine.dispose();
  });

  it("throws on any use after dispose", () => {
    const engine = module.createEngine(LIFE);
    engine.dispose();
    engine.dispose(); // disposing twice is harmless
    expect(() => engine.step()).toThrow(/disposed/);
    expect(() => engine.width).toThrow(/disposed/);
  });
});

describe("cell views", () => {
  it("read cells in place, through offset and stride", () => {
    const engine = module.createEngine({ ...LIFE, width: 4, height: 3 });
    engine.setCell(3, 2, 1);
    const view = engine.cells();
    expect([view.width, view.height]).toEqual([4, 3]);
    expect(view.data[view.offset + 2 * view.stride + 3]).toBe(1);
    expect(view.data[view.offset]).toBe(0);
    engine.dispose();
  });

  it("must be fetched again after memory grows, and the fresh view is correct", () => {
    const engine = module.createEngine({ ...LIFE, width: 8, height: 8 });
    engine.setCell(4, 4, 1);
    const before = engine.cells();
    // Two 3000 × 3000 buffers need ~18 MB more memory than the module has, so memory grows
    // and the old ArrayBuffer is detached (its length drops to 0).
    engine.resize(3000, 3000);
    expect(before.data.byteLength).toBe(0);
    const after = engine.cells();
    // Centered: (4, 4) on 8×8 moves by (3000 - 8) / 2 = 1496 in each direction.
    expect(after.data[after.offset + 1500 * after.stride + 1500]).toBe(1);
    expect(engine.population()).toBe(1);
    engine.dispose();
  });
});

describe("serialization", () => {
  it("round-trips, and the restored engine evolves identically", () => {
    const original = module.createEngine({
      width: 30,
      height: 20,
      rule: "B36/S23",
      boundary: "wrap",
    });
    original.randomize(0.35, 42);
    original.step(7);
    const state = original.serialize();
    expect(state).toMatchObject({
      version: 1,
      width: 30,
      height: 20,
      rule: "B36/S23",
      generation: 7,
    });
    expect(state.boundary).toBe("wrap");

    const restored = module.restoreEngine(state);
    expect(restored.serialize()).toEqual(state);
    original.step(25);
    restored.step(25);
    expect(restored.serialize()).toEqual(original.serialize());
    original.dispose();
    restored.dispose();
  });

  it("rejects malformed state", () => {
    const state = module.createEngine(LIFE).serialize();
    expect(() => module.restoreEngine({ ...state, cells: new Uint8Array(3) })).toThrow(
      /expected 25 cells, got 3/,
    );
    expect(() => module.restoreEngine({ ...state, topology: "square-von-neumann" })).toThrow(
      /doesn't match its rule/,
    );
    expect(() => module.restoreEngine({ ...state, generation: -1 })).toThrow(/generation/);
    expect(() => module.restoreEngine({ ...state, version: 2 as 1 })).toThrow(/version 2/);
  });
});

describe("checking rules", () => {
  it("gives the canonical form without changing any engine", () => {
    expect(module.checkRule(" 23/3 ")).toEqual({ ok: true, rule: "B3/S23" });
    expect(module.checkRule("b36/s23")).toEqual({ ok: true, rule: "B36/S23" });
  });

  it("explains invalid rules", () => {
    const result = module.checkRule("B3/S2x");
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error).toContain("unexpected 'x' at position 6");
    expect(module.checkRule("")).toMatchObject({ ok: false });
  });
});

describe("RLE", () => {
  it("parses patterns, rules, bounded grids and comments", () => {
    const rle = module.parseRle(
      "#N Glider\n#C test: still\nx = 3, y = 3, rule = B3/S23:T8,6\nbob$2bo$3o!",
    );
    expect(rle.pattern).toEqual(GLIDER);
    expect(rle.rule).toBe("B3/S23");
    expect(rle.boundedGrid).toEqual({ width: 8, height: 6, boundary: "wrap" });
    expect(rle.comments).toEqual(["N Glider", "C test: still"]);
    const plain = module.parseRle("x = 2, y = 1\n2o!");
    expect([plain.rule, plain.boundedGrid]).toEqual([null, null]);
  });

  it("explains parse errors with a line number", () => {
    expect(() => module.parseRle("x = 2, y = 1\n3o!")).toThrow(/line 2: the pattern is larger/);
  });
});
