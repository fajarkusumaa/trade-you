// Tiny external store so the imperative chart controller can push legend
// state to React (read with useSyncExternalStore).

export interface Store<T> {
  get: () => T;
  set: (next: T) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      value = next;
      listeners.forEach((l) => l());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export interface LegendValue {
  text: string;
  color: string;
}

export interface LegendItem {
  id: string;
  label: string;
  color: string;
  visible: boolean;
  lower: boolean;
  values: LegendValue[];
  /** Top offset (px) of the item's pane inside the chart container; lower panes only. */
  top: number | null;
}
