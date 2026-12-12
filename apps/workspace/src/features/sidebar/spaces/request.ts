export type SpacePanel = "switch" | "create";

const OPEN_SPACE_EVENT = "skriuw:sidebar-space-open";

let pending: SpacePanel | null = null;

/**
 * @name requestSpacePanel
 * @description Asks the notes sidebar to open the space switcher or the new
 * space field. The request is kept until a sidebar picks it up, so it also
 * works when the sidebar is still opening.
 * @example
 * openSidebar();
 * requestSpacePanel("create");
 */
export function requestSpacePanel(panel: SpacePanel): void {
  pending = panel;
  window.dispatchEvent(new CustomEvent(OPEN_SPACE_EVENT));
}

/**
 * @name onSpacePanelRequest
 * @description Subscribes the sidebar to panel requests and returns the
 * unsubscribe function. A request made before the sidebar mounted is delivered
 * right away.
 * @example
 * useEffect(() => onSpacePanelRequest(setPanel), []);
 */
export function onSpacePanelRequest(listener: (panel: SpacePanel) => void): () => void {
  function handle(): void {
    const panel = pending;
    pending = null;
    if (panel !== null) {
      listener(panel);
    }
  }
  window.addEventListener(OPEN_SPACE_EVENT, handle);
  handle();
  return () => window.removeEventListener(OPEN_SPACE_EVENT, handle);
}
