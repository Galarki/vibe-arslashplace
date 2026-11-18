/**
 * A minimal observable store, made for React's useSyncExternalStore.
 * Lets non-React code (the game engine) publish state to React components.
 */
import { useSyncExternalStore } from "react";

export class Store<T extends object> {
  #state: T;
  #listeners = new Set<() => void>();

  constructor(initial: T) {
    this.#state = initial;
  }

  get = (): T => this.#state;

  /** Shallow-merges `patch`; listeners only run if something changed. */
  set(patch: Partial<T>) {
    const changed = (Object.keys(patch) as (keyof T)[]).some((k) => !Object.is(patch[k], this.#state[k]));
    if (!changed) return;
    this.#state = { ...this.#state, ...patch };
    this.#listeners.forEach((listener) => listener());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
}

export function useStore<T extends object>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
