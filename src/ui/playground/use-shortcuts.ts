import { useEffect } from "react";
import type { PlaygroundController } from "./controller";

/** The keyboard shortcuts, as listed in the help popover. */
export const SHORTCUTS: readonly { keys: string; action: string }[] = [
  { keys: "Space", action: "Play / pause" },
  { keys: "N or →", action: "Step one generation" },
  { keys: "R", action: "Randomize" },
  { keys: "C", action: "Clear" },
  { keys: "+ / −", action: "Zoom in / out" },
  { keys: "0", action: "Show the whole grid" },
];

/** Typing in these must never trigger a shortcut. */
const TEXT_ENTRY = "input, select, textarea, [contenteditable]";

function isButton(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("button") !== null;
}

export function useShortcuts(controller: PlaygroundController | undefined): void {
  useEffect(() => {
    if (!controller) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest(TEXT_ENTRY)) return;
      const key = event.key.toLowerCase();
      // Holding N or a zoom key repeats it; holding the others shouldn't repeat their action.
      const repeats = ["n", "arrowright", "+", "=", "-"];
      if (event.repeat && !repeats.includes(key)) return;
      if (key === " ") controller.toggleRunning();
      else if (key === "n" || key === "arrowright") controller.step();
      else if (key === "r") controller.randomize();
      else if (key === "c") controller.clear();
      else if (key === "+" || key === "=")
        controller.zoomIn(); // "=" is "+" without Shift
      else if (key === "-") controller.zoomOut();
      else if (key === "0") controller.fitView();
      else return;
      event.preventDefault(); // no page scroll on Space
    };
    // A focused button is "clicked" when Space is released; since Space already toggled
    // playback above, cancel that click so e.g. a focused Randomize button doesn't also fire.
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " " && isButton(event.target)) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [controller]);
}
