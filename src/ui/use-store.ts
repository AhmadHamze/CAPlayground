import { useSyncExternalStore } from "react";
import type { Store } from "./store";

/** Reads part of a store and re-renders when that part changes.
 *
 * `select` must return a primitive or a value already stored in the store (not a new object or
 * array built on each call): React compares results by reference, and a fresh object every time
 * would look like a change on every render. */
export function useStore<T extends object, U>(store: Store<T>, select: (value: T) => U): U {
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}
