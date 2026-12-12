import { expect, it } from "vitest";
import { loadEngineForTests } from "../../engine/testing/load-node";
import { RULE_PRESETS } from "./presets";

it("every rule preset is valid and already canonical", async () => {
  const module = await loadEngineForTests();
  for (const { rule } of RULE_PRESETS) {
    // Canonical matters: the presets menu finds the current rule by comparing strings.
    expect(module.checkRule(rule)).toEqual({ ok: true, rule });
  }
});
