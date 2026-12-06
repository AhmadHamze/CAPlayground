// The shared fixtures (see fixtures/README.md), run through the WASM engine. The Rust test
// suite runs the same files natively.
import { beforeAll, describe, expect, it } from "vitest";
import { checkExpectation, type Fixture, loadFixtures, parseExpectation } from "./testing/fixtures";
import { loadEngineForTests } from "./testing/load-node";
import type { EngineModule } from "./types";

let module: EngineModule;
let fixtures: Fixture[];
beforeAll(async () => {
  module = await loadEngineForTests();
  fixtures = loadFixtures(module);
});

describe("fixtures through WASM", () => {
  it("finds the fixture files", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(10);
  });

  it("every fixture behaves as described", () => {
    const failures: string[] = [];
    for (const { name, rle, tests } of fixtures) {
      if (tests.length === 0) failures.push(`${name}: has no #C test: line`);
      for (const line of tests) {
        const problem = checkExpectation(module, rle, parseExpectation(line));
        if (problem) failures.push(`${name} [${line}]: ${problem}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
