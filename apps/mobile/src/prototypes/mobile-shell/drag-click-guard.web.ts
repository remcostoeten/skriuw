const DRAG_PX = 10;

export function installDragClickGuard(): () => void {
  let x = 0;
  let y = 0;

  function onDown(event: PointerEvent) {
    x = event.clientX;
    y = event.clientY;
  }

  function onClick(event: MouseEvent) {
    const keyboard = event.detail === 0;
    if (!keyboard && Math.hypot(event.clientX - x, event.clientY - y) > DRAG_PX) {
      event.stopPropagation();
      event.preventDefault();
    }
  }

  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("click", onClick, true);
  return () => {
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("click", onClick, true);
  };
}
