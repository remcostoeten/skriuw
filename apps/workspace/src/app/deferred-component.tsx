import { createElement, useEffect, useSyncExternalStore, type ComponentType } from "react";

/**
 * @name deferComponent
 * @description Keeps a component's code out of the startup bundle. Call
 * `preload` before the first render when the first screen shows it, and right
 * after the first commit otherwise. It renders synchronously once loaded and
 * renders nothing until then. A failed load is logged and tried again on the
 * next mount.
 *
 * @example
 * const TrashView = deferComponent(async () => (await import("./trash-view")).TrashView);
 * void TrashView.preload();
 */
export function deferComponent<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  let loaded: ComponentType<Props> | null = null;
  let loading: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  function preload(): Promise<void> {
    loading ??= load().then(
      (component) => {
        loaded = component;
        listeners.forEach((listener) => listener());
      },
      (error: Error) => {
        loading = null;
        console.error("deferred surface failed to load", error);
      },
    );
    return loading;
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function read() {
    return loaded;
  }

  function Deferred(props: Props) {
    const Loaded = useSyncExternalStore(subscribe, read, read);
    useEffect(() => {
      void preload();
    }, []);
    return Loaded ? createElement(Loaded, props) : null;
  }

  return Object.assign(Deferred, { preload });
}
