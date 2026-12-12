// A tiny observable store: a value, a way to change it, and a way to be told when it changes.
// React components read it through `useStore` (use-store.ts); plain TypeScript (such as the
// playground controller) uses it directly. Never put per-cell data in a store.

export interface Store<T extends object> {
  get(): T;
  /** Merges `changes` into the value. Listeners run only if some field actually changed. */
  set(changes: Partial<T>): void;
  /** Calls `listener` after every change; returns a function that unsubscribes. */
  subscribe(listener: () => void): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(changes) {
      const changed = (Object.keys(changes) as (keyof T)[]).some(
        (key) => !Object.is(changes[key], value[key]),
      );
      if (!changed) return;
      // A new object each time, so React can tell "changed" from "same" by reference.
      value = { ...value, ...changes };
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
