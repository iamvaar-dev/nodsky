export const pointerLimits = { sensitive: 5, standard: 10, controller: 16 };

export function pointerMode(value, platform = process.platform) {
  if (typeof value === 'string' && Object.hasOwn(pointerLimits, value)) return value;
  return platform === 'win32' ? 'standard' : 'sensitive';
}

export const pointDistance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function distanceToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return pointDistance(point, start);
  const t = Math.max(
    0,
    Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq),
  );
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

export function movedDuringAction(mode, expected, current) {
  return pointDistance(expected, current) > pointerLimits[pointerMode(mode)];
}

export function movedOutsideCorridor(mode, start, end, current, extra = 16) {
  const tolerance = pointerLimits[pointerMode(mode)] + extra;
  return distanceToSegment(current, start, end) > tolerance;
}

export function watchMovement(mode, platform = process.platform) {
  const resolved = pointerMode(mode, platform);
  const limit = Math.max(6, pointerLimits[resolved]);
  let origin;
  let anchor;
  let previous;
  return (point, now = performance.now()) => {
    if (!origin) {
      origin = anchor = point;
      previous = now;
      return false;
    }
    const offset = pointDistance(anchor, point);
    if (offset > limit) return true;
    if (resolved === 'controller') {
      if (pointDistance(origin, point) > 64) return true;
      const allowance = Math.min(150, Math.max(0, now - previous)) / 40;
      previous = now;
      const fraction = offset ? Math.min(1, allowance / offset) : 0;
      anchor = {
        x: anchor.x + (point.x - anchor.x) * fraction,
        y: anchor.y + (point.y - anchor.y) * fraction,
      };
    }
    return false;
  };
}

export function alignWindowsPointer(target, current, screen, move, mode) {
  const atTarget = (p) => p.x === target.x && p.y === target.y;
  if (atTarget(current)) return;
  const physical = screen.dipToScreenPoint(target);
  move(physical);
  const observed = screen.getCursorScreenPoint();
  if (atTarget(observed)) return;
  if (mode && !movedDuringAction(mode, target, observed)) {
    move(physical);
    if (atTarget(screen.getCursorScreenPoint())) return;
  }
  throw new Error('Paused · The pointer moved off target.');
}

export function windowsTyping(held) {
  for (let vk = 8; vk < 223; vk++) {
    if (vk >= 0xc3 && vk <= 0xda) continue;
    if (held(vk) < 0) return true;
  }
  return false;
}
