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
    border: read("--border", "rgba(128, 128, 128, 0.5)"),
  };
}

/** Converts a wheel event's scroll amount to pixels, whatever unit the browser reports it in. */
function wheelPixels(event: WheelEvent): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 16;
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * window.innerHeight;
  return event.deltaY;
}

/** How much one pixel of wheel scrolling zooms: a typical mouse notch (100 px) is about 1.2×,
 * and trackpads, which send many small amounts, zoom smoothly. */
const WHEEL_ZOOM_RATE = 0.002;

export function PlaygroundPage() {
  // Created once per visit to the page. Settings start from what was saved last time.
  const [stores] = useState(() => ({
    settings: createStore(loadSettings(browserStorage())),
    live: createStore({ ...INITIAL_LIVE_STATE }),
  }));
  const [status, setStatus] = useState<Status>({ state: "loading" });
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** The last pointer position of a drag that pans the view (instead of drawing). */
  const panRef = useRef<{ x: number; y: number } | undefined>(undefined);
  const [panning, setPanning] = useState(false);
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

        // The wheel (and a trackpad pinch, which browsers report as a wheel with Ctrl held)
        // zooms around the pointer. Registered by hand because React's wheel listeners are
        // passive, and only an active one can stop the page from scrolling or zooming.
        const onWheel = (event: WheelEvent) => {
          event.preventDefault();
          const factor = Math.exp(-wheelPixels(event) * WHEEL_ZOOM_RATE);
          controller.zoomBy(factor, event.clientX, event.clientY);
        };
        canvas.addEventListener("wheel", onWheel, { passive: false });
        cleanups.push(() => canvas.removeEventListener("wheel", onWheel));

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

  // A drag pans the view when it starts with the middle button, with Shift held, or while
  // running (when cells can't be edited anyway); otherwise it draws.
  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!ready) return;
    const pans = event.button === 1 || (event.button === 0 && (event.shiftKey || running));
    if (pans) {
      event.preventDefault(); // no autoscroll or paste on middle click
      panRef.current = { x: event.clientX, y: event.clientY };
      setPanning(true);
      // Keep receiving moves while the button is held, even outside the canvas.
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (event.button !== 0) return;
    const cell = ready.renderer.cellAt(event.clientX, event.clientY);
    if (cell && ready.controller.beginStroke(cell.x, cell.y)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!ready || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const pan = panRef.current;
    if (pan) {
      ready.controller.panBy(event.clientX - pan.x, event.clientY - pan.y);
      panRef.current = { x: event.clientX, y: event.clientY };
      return;
    }
    const cell = ready.renderer.cellAt(event.clientX, event.clientY);
    if (cell) ready.controller.continueStroke(cell.x, cell.y);
  };
  const onPointerEnd = () => {
    panRef.current = undefined;
    setPanning(false);
    ready?.controller.endStroke();
  };

  return (
    <div
      className={`${styles.page} ${running ? styles.running : ""} ${panning ? styles.panning : ""}`}
    >
      <h1 className={styles.visuallyHidden}>2D playground</h1>
      <div ref={stageRef} className={styles.stage}>
        <canvas
          ref={canvasRef}
          className={styles.canvas}
          aria-label="Cell grid. While paused, click a cell to toggle it or drag to draw. Scroll to zoom; drag with Shift or the middle button to move around."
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
