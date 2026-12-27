import { type FormEvent, useId, useMemo, useState } from "react";
import type { BoundaryKind } from "../../engine/types";
import type { Store } from "../store";
import { useStore } from "../use-store";
import type { LiveState, PlaygroundController } from "./controller";
import styles from "./Playground.module.css";
import { RULE_PRESETS, SIZE_PRESETS } from "./presets";
import { isSpeed, isValidSide, MAX_SIDE, type PlaygroundSettings, SPEEDS } from "./settings";
import { SHORTCUTS } from "./use-shortcuts";

export interface ControlsProps {
  controller: PlaygroundController;
  settings: Store<PlaygroundSettings>;
  live: Store<LiveState>;
}

export function Controls(props: ControlsProps) {
  return (
    <>
      <Playback {...props} />
      <Readout live={props.live} />
      <ZoomField {...props} />
      <RuleField {...props} />
      <SizeField {...props} />
      <BoundaryField {...props} />
      <Population {...props} />
      <ShortcutsHelp />
    </>
  );
}

function Playback({ controller, settings, live }: ControlsProps) {
  const running = useStore(live, (s) => s.running);
  const speed = useStore(settings, (s) => s.speed);
  const id = useId();
  return (
    <section className={styles.group} aria-label="Playback">
      <div className={styles.row}>
        <button
          type="button"
          className={styles.primary}
          onClick={() => controller.toggleRunning()}
          aria-keyshortcuts="Space"
        >
          {running ? "Pause" : "Play"}
        </button>
        <button type="button" onClick={() => controller.step()} aria-keyshortcuts="N ArrowRight">
          Step
        </button>
      </div>
      <label className={styles.field} htmlFor={`${id}-speed`}>
        Speed
        <select
          id={`${id}-speed`}
          value={String(speed)}
          onChange={(event) => {
            const value = event.target.value === "max" ? "max" : Number(event.target.value);
            if (isSpeed(value)) controller.setSpeed(value);
          }}
        >
          {SPEEDS.map((s) => (
            <option key={s} value={String(s)}>
              {s === "max" ? "Max" : `${s} steps/s`}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

function Readout({ live }: { live: Store<LiveState> }) {
  const generation = useStore(live, (s) => s.generation);
  const population = useStore(live, (s) => s.population);
  const stepsPerSecond = useStore(live, (s) => s.stepsPerSecond);
  const running = useStore(live, (s) => s.running);
  const format = new Intl.NumberFormat();
  return (
    <section className={styles.group} aria-label="Statistics">
      <dl className={styles.stats}>
        <dt>Generation</dt>
        <dd>{format.format(generation)}</dd>
        <dt>Population</dt>
        <dd>{format.format(population)}</dd>
        <dt>Actual speed</dt>
        <dd>{stepsPerSecond === null ? "–" : `${format.format(Math.round(stepsPerSecond))}/s`}</dd>
      </dl>
      {running && <p className={styles.hint}>Pause to edit cells.</p>}
    </section>
  );
}

const zoomFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function ZoomField({ controller, live }: ControlsProps) {
  const zoom = useStore(live, (s) => s.zoom);
  const fitted = zoom <= 1;
  return (
    <section className={styles.group} aria-label="Zoom">
      <span className={styles.field}>
        Zoom: {fitted ? "whole grid" : `${zoomFormat.format(zoom)}×`}
      </span>
      <div className={styles.row}>
        <button
          type="button"
          onClick={() => controller.zoomOut()}
          disabled={fitted}
          aria-label="Zoom out"
          aria-keyshortcuts="-"
        >
          −
        </button>
        <button
          type="button"
          onClick={() => controller.zoomIn()}
          aria-label="Zoom in"
          aria-keyshortcuts="+"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => controller.fitView()}
          disabled={fitted}
          aria-keyshortcuts="0"
        >
          Fit
        </button>
      </div>
      <p className={styles.hint}>
        Scroll over the grid to zoom. Drag with Shift or the middle button to move around (or just
        drag while running).
      </p>
    </section>
  );
}

function RuleField({ controller, settings }: ControlsProps) {
  const rule = useStore(settings, (s) => s.rule);
  const [text, setText] = useState(rule);
  // When the rule changes from outside the text field (a preset, or applying the field itself),
  // show it. Adjusting state during render is React's recommended way to follow a prop.
  const [shownRule, setShownRule] = useState(rule);
  if (rule !== shownRule) {
    setShownRule(rule);
    setText(rule);
  }
  const check = useMemo(() => controller.checkRule(text), [controller, text]);
  const id = useId();

  const apply = () => {
    if (!check.ok) return; // keep the text and its error; the current rule stays
    if (check.rule === rule)
      setText(rule); // e.g. "b3/s23" → "B3/S23"
    else controller.setRule(check.rule);
  };
  const preset = RULE_PRESETS.find((p) => p.rule === rule);

  return (
    <section className={styles.group} aria-label="Rule">
      <label className={styles.field} htmlFor={`${id}-preset`}>
        Rule
        <select
          id={`${id}-preset`}
          value={preset?.rule ?? ""}
          onChange={(event) => {
            if (event.target.value) controller.setRule(event.target.value);
          }}
        >
          {!preset && <option value="">Custom</option>}
          {RULE_PRESETS.map((p) => (
            <option key={p.rule} value={p.rule}>
              {p.name} ({p.rule})
            </option>
          ))}
        </select>
      </label>
      <input
        className={styles.ruleInput}
        aria-label="Rule in B/S notation"
        aria-invalid={!check.ok}
        aria-describedby={check.ok ? undefined : `${id}-error`}
        value={text}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => setText(event.target.value)}
        onBlur={apply}
        onKeyDown={(event) => {
          if (event.key === "Enter") apply();
          if (event.key === "Escape") setText(rule);
        }}
      />
      {check.ok ? (
        <p className={styles.hint}>
          {check.rule === rule
            ? "Enter B/S notation, e.g. B3/S23. End with V to count only the 4 side neighbors."
            : "Press Enter to apply."}
        </p>
      ) : (
        <p id={`${id}-error`} className={styles.error}>
          {check.error}
        </p>
      )}
    </section>
  );
}

function SizeField({ controller, settings }: ControlsProps) {
  const width = useStore(settings, (s) => s.width);
  const height = useStore(settings, (s) => s.height);
  const isPreset = width === height && SIZE_PRESETS.includes(width);
  const [customOpen, setCustomOpen] = useState(false);
  const id = useId();
  const showCustom = customOpen || !isPreset;

  return (
    <section className={styles.group} aria-label="Grid size">
      <label className={styles.field} htmlFor={`${id}-size`}>
        Grid size
        <select
          id={`${id}-size`}
          value={showCustom ? "custom" : String(width)}
          onChange={(event) => {
            if (event.target.value === "custom") {
              setCustomOpen(true);
            } else {
              setCustomOpen(false);
              const side = Number(event.target.value);
              controller.resize(side, side);
            }
          }}
        >
          {SIZE_PRESETS.map((side) => (
            <option key={side} value={String(side)}>
              {side} × {side}
            </option>
          ))}
          <option value="custom">Custom…</option>
        </select>
      </label>
      {showCustom && (
        <CustomSize
          key={`${width}x${height}`}
          width={width}
          height={height}
          onApply={(w, h) => controller.resize(w, h)}
        />
      )}
    </section>
  );
}

function CustomSize(props: {
  width: number;
  height: number;
  onApply: (width: number, height: number) => void;
}) {
  const [width, setWidth] = useState(String(props.width));
  const [height, setHeight] = useState(String(props.height));
  const [error, setError] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const [w, h] = [Number(width), Number(height)];
    if (!isValidSide(w) || !isValidSide(h)) {
      setError(`Width and height must be whole numbers from 1 to ${MAX_SIDE}.`);
      return;
    }
    setError(null);
    props.onApply(w, h);
  };
  return (
    <form className={styles.customSize} onSubmit={submit} noValidate>
      <input
        aria-label="Width"
        inputMode="numeric"
        value={width}
        onChange={(event) => setWidth(event.target.value)}
      />
      <span aria-hidden="true">×</span>
      <input
        aria-label="Height"
        inputMode="numeric"
        value={height}
        onChange={(event) => setHeight(event.target.value)}
      />
      <button type="submit">Apply</button>
      {error && <p className={styles.error}>{error}</p>}
    </form>
  );
}

function BoundaryField({ controller, settings }: ControlsProps) {
  const boundary = useStore(settings, (s) => s.boundary);
  const id = useId();
  return (
    <section className={styles.group} aria-label="Edges">
      <label className={styles.field} htmlFor={`${id}-boundary`}>
        Edges
        <select
          id={`${id}-boundary`}
          value={boundary}
          onChange={(event) => controller.setBoundary(event.target.value as BoundaryKind)}
        >
          <option value="wrap">Wrap around (torus)</option>
          <option value="dead">Dead (nothing beyond)</option>
          <option value="clamp">Clamp (copy the edge cells)</option>
        </select>
      </label>
    </section>
  );
}

function Population({ controller, settings }: ControlsProps) {
  const density = useStore(settings, (s) => s.density);
  const id = useId();
  return (
    <section className={styles.group} aria-label="Fill">
      <label className={styles.field} htmlFor={`${id}-density`}>
        Random fill: {Math.round(density * 100)}%
        <input
          id={`${id}-density`}
          type="range"
          min={0.05}
          max={0.95}
          step={0.05}
          value={density}
          onChange={(event) => controller.setDensity(Number(event.target.value))}
        />
      </label>
      <div className={styles.row}>
        <button type="button" onClick={() => controller.randomize()} aria-keyshortcuts="R">
          Randomize
        </button>
        <button type="button" onClick={() => controller.clear()} aria-keyshortcuts="C">
          Clear
        </button>
      </div>
    </section>
  );
}

function ShortcutsHelp() {
  const id = useId();
  return (
    <section className={styles.group}>
      {/* The browser's built-in popover: opens on click, closes on Escape or a click outside. */}
      <button type="button" className={styles.link} popoverTarget={`${id}-shortcuts`}>
        Keyboard shortcuts
      </button>
      <div id={`${id}-shortcuts`} popover="auto" className={styles.popover}>
        <h2>Keyboard shortcuts</h2>
        <dl className={styles.stats}>
          {SHORTCUTS.map((s) => (
            <div key={s.keys} className={styles.contents}>
              <dt>
                <kbd>{s.keys}</kbd>
              </dt>
              <dd>{s.action}</dd>
            </div>
          ))}
        </dl>
        <p className={styles.hint}>
          While paused, click a cell to toggle it, or drag to draw (or erase, if you start on a live
          cell). Scroll to zoom around the pointer; drag with Shift or the middle button, or any
          drag while running, to move around.
        </p>
      </div>
    </section>
  );
}
