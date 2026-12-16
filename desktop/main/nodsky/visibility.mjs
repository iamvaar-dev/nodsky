export class Visibility {
  constructor(win) {
    this.win = win;
    this.parked = false;
  }
  park(point, { force = false } = {}) {
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return false;
    if (!force && this.win.isFocused()) return false;
    if (point) {
      const b = this.win.getBounds();
      if (point.x < b.x || point.y < b.y || point.x >= b.x + b.width || point.y >= b.y + b.height)
        return false;
    }
    this.parked = true;
    this.win.hide();
    return true;
  }
  restore() {
    if (!this.parked) return;
    this.parked = false;
    if (this.win && !this.win.isDestroyed() && !this.win.isVisible()) this.win.showInactive();
  }
}

export function watchActiveWindow(win, onActive, intervalMs = 200) {
  const timer = setInterval(() => {
    if (win.isDestroyed()) {
      clearInterval(timer);
      return;
    }
    if (!win.isFocused()) onActive();
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
