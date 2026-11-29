import { useEffect, useState } from "react";
import { loadEngine } from "../../engine/load";

type EngineStatus =
  | { state: "loading" }
  | { state: "ready"; abiVersion: number }
  | { state: "error"; message: string };

export function AboutPage() {
  const [engine, setEngine] = useState<EngineStatus>({ state: "loading" });

  useEffect(() => {
    let cancelled = false;
    loadEngine().then(
      (module) => {
        if (!cancelled) setEngine({ state: "ready", abiVersion: module.abiVersion });
      },
      (error: unknown) => {
        if (!cancelled) setEngine({ state: "error", message: String(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <h1>About</h1>
      <p>
        A non-commercial side project for experimenting with cellular automata. Everything runs in
        your browser; the simulation engine is written in Rust and compiled to WebAssembly.
      </p>
      <p>
        Engine: {engine.state === "loading" && "loading…"}
        {engine.state === "ready" && `WebAssembly module loaded (interface v${engine.abiVersion})`}
        {engine.state === "error" && `failed to load (${engine.message})`}
      </p>
    </>
  );
}
