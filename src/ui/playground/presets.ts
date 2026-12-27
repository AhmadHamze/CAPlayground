/** Rule presets offered next to the rule field, in canonical form (as the engine writes them). */
export const RULE_PRESETS: readonly { name: string; rule: string }[] = [
  { name: "Life", rule: "B3/S23" },
  { name: "HighLife", rule: "B36/S23" },
  { name: "Seeds", rule: "B2/S" },
  { name: "Day & Night", rule: "B3678/S34678" },
  { name: "Maze", rule: "B3/S12345" },
  { name: "Replicator", rule: "B1357/S1357" },
  { name: "Parity", rule: "B13/S13V" },
];

/** Square sizes offered in the size menu; any other size is "Custom". */
export const SIZE_PRESETS: readonly number[] = [32, 64, 128, 256, 512];
