import { type PointerEvent, useEffect, useRef, useState } from "react";
import { loadEngine } from "../../engine/load";
import { CanvasRenderer, type RendererColors } from "../../render/canvas-renderer";
import { Controls } from "../playground/Controls";
import { INITIAL_LIVE_STATE, PlaygroundController } from "../playground/controller";
import styles from "../playground/Playground.module.css";
import { browserStorage, loadSettings, saveSettings } from "../playground/settings";
import { useShortcuts } from "../playground/use-shortcuts";
import { createStore } from "../store";
import { useStore } from "../use-store";

type Status =
  | { state: "loading" }
  | { state: "ready"; controller: PlaygroundController; renderer: CanvasRenderer }
  | { state: "error"; message: string };

/** Cell colors come from CSS variables (see global.css), so they follow the light/dark theme. */
function readColors(element: Element): RendererColors {
  const style = getComputedStyle(element);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    dead: read("--cell-dead", "#ffffff"),
    alive: read("--cell-alive", "#000000"),
    gridLine: read("--grid-line", "rgba(128, 128, 128, 0.3)"),
  };
}

export function PlaygroundPage() {
  // Created once per visit to the page. Settings start from what was saved last time.
  const [stores] = useState(() => ({
    settings: createStore(loadSettings(browserStorage())),
    live: createStore({ ...INITIAL_LIVE_STATE }),
  }));
  const [status, setStatus] = useState<Status>({ state: "loading" });
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const running = useStore(stores.live, (s) => s.running);

  useEffect(() => {
    let cancelled = false;
    const cleanups: (() => void)[] = [];

    loadEngine().then(
      (module) => {
        const stage = stageRef.current;
        const canvas = canvasRef.current;
        if (cancelled || !stage || !canvas) return;
        const renderer = new CanvasRenderer(canvas);
        renderer.setColors(readColors(canvas));
        const measure = () =>
          renderer.setAvailableSize(stage.clientWidth, stage.clientHeight, devicePixelRatio);
        measure();
        const controller = new PlaygroundController({ module, renderer, ...stores });
        cleanups.push(() => controller.dispose());

        // Refit the grid whenever the stage changes size (window resize, browser zoom).
        const observer = new ResizeObserver(() => {
          measure();
          controller.requestDraw();
        });
        observer.observe(stage);
        cleanups.push(() => observer.disconnect());

        // Follow the system's light/dark switch.
        const dark = matchMedia("(prefers-color-scheme: dark)");
        const onSchemeChange = () => {
          renderer.setColors(readColors(canvas));
          controller.requestDraw();
        };
        dark.addEventListener("change", onSchemeChange);
        cleanups.push(() => dark.removeEventListener("change", onSchemeChange));

        // Save settings whenever they change.
        const storage = browserStorage();
        cleanups.push(
          stores.settings.subscribe(() => saveSettings(storage, stores.settings.get())),
        );

        setStatus({ state: "ready", controller, renderer });
      },
      (error: unknown) => {
        if (!cancelled) setStatus({ state: "error", message: String(error) });
      },
    );

    return () => {
      cancelled = true;
      for (const cleanup of cleanups.reverse()) cleanup();
    };
  }, [stores]);

  const ready = status.state === "ready" ? status : undefined;
  useShortcuts(ready?.controller);

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!ready || event.button !== 0) return;
    const cell = ready.renderer.cellAt(event.clientX, event.clientY);
    if (cell && ready.controller.beginStroke(cell.x, cell.y)) {
      // Keep receiving moves while the button is held, even outside the canvas.
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!ready || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const cell = ready.renderer.cellAt(event.clientX, event.clientY);
    if (cell) ready.controller.continueStroke(cell.x, cell.y);
  };
  const onPointerEnd = () => ready?.controller.endStroke();

  return (
    <div className={`${styles.page} ${running ? styles.running : ""}`}>
      <h1 className={styles.visuallyHidden}>2D playground</h1>
      <div ref={stageRef} className={styles.stage}>
        <canvas
          ref={canvasRef}
          className={styles.canvas}
          aria-label="Cell grid. While paused, click a cell to toggle it or drag to draw."
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
        />
        {status.state === "loading" && <p className={styles.overlay}>Loading the engine…</p>}
        {status.state === "error" && (
          <p className={styles.overlay} role="alert">
            The simulation engine failed to load: {status.message}
          </p>
        )}
      </div>
      <aside className={styles.panel} aria-label="Controls">
        {ready && <Controls controller={ready.controller} {...stores} />}
      </aside>
    </div>
  );
}
