import {
  movedOutsideCorridor,
  pointerMode as normalizePointerMode,
  watchMovement,
} from './nodsky/input-guard.mjs';

const pointerOps = new Set([
  'press',
  'focus',
  'type',
  'select',
  'set_value',
  'hover',
  'double_click',
  'right_click',
  'drag',
  'scroll',
  'click_at',
  'hover_at',
  'drag_at',
  'scroll_at',
  'window_action',
]);

const inputOps = new Set([...pointerOps, 'open', 'key', 'copy_region', 'record']);

export function nodskyControls({
  shortcuts,
  point,
  show,
  stop,
  typing = () => false,
  onError = () => {},
  pointerMode = () => 'sensitive',
  escapeHide,
}) {
  const summon = 'CommandOrControl+Alt+Space';
  const interrupt = 'CommandOrControl+Alt+X';
  let timer;
  let active;
  let watcher;
  let activePath;
  let moving = 0;
  let epoch = 0;
  let interrupted = false;
  let registered = false;
  let emergency = false;
  let escapeArmed = false;
  let lastEscapeAt = 0;
  let escapeTimer;

  function disarmEscape() {
    clearTimeout(escapeTimer);
    escapeTimer = undefined;
    if (escapeArmed) shortcuts.unregister('Escape');
    escapeArmed = false;
  }

  function armEscape() {
    if (escapeArmed || !escapeHide) return;
    escapeArmed = shortcuts.register('Escape', () => {
      const now = Date.now();
      takeOver('escape');
      if (now - lastEscapeAt < 1000) {
        escapeHide();
      } else {
        armEscape();
        clearTimeout(escapeTimer);
        escapeTimer = setTimeout(() => {
          if (!active) disarmEscape();
        }, 1050);
      }
      lastEscapeAt = now;
    });
  }

  function disarm() {
    clearInterval(timer);
    timer = undefined;
    active = undefined;
    watcher = undefined;
    activePath = undefined;
    if (emergency) shortcuts.unregister(interrupt);
    emergency = false;
    disarmEscape();
  }

  function takeOver(reason = 'pointer') {
    if (!active) return;
    const id = active;
    epoch++;
    disarm();
    interrupted = true;
    try {
      const pending = stop(id, reason);
      if (pending && typeof pending.catch === 'function')
        pending.catch((error) => onError(error instanceof Error ? error.message : String(error)));
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  }

  function sample() {
    if (!active) return;
    if (typing()) {
      takeOver('typing');
      return;
    }
    const current = point();
    if (activePath) {
      if (
        movedOutsideCorridor(
          normalizePointerMode(pointerMode()),
          activePath.start,
          activePath.end,
          current,
          activePath.tolerance ?? 16,
        )
      )
        takeOver('pointer');
      return;
    }
    if (moving) return;
    if (watcher?.(current)) takeOver('pointer');
  }

  function resetWatcher() {
    watcher = watchMovement(normalizePointerMode(pointerMode()));
    watcher(point());
  }

  return {
    enable() {
      if (!registered) registered = shortcuts.register(summon, show);
      return registered;
    },
    get epoch() {
      return epoch;
    },
    get activeRun() {
      return active;
    },
    setPointerMode() {
      if (active) resetWatcher();
    },
    watch(id) {
      if (active === id && !interrupted) return;
      epoch++;
      interrupted = false;
      disarm();
      if (!id) return;
      active = id;
      resetWatcher();
      emergency = shortcuts.register(interrupt, () => takeOver('shortcut'));
      armEscape();
      timer = setInterval(sample, 45);
    },
    abortOnDisplayChange() {
      if (active) takeOver('display_changed');
    },
    async withEscapePassthrough(work) {
      const restore = escapeArmed;
      if (restore) disarmEscape();
      try {
        return await work();
      } finally {
        if (restore && active && !interrupted) armEscape();
      }
    },
    beforeInput(op, meta = {}) {
      if (interrupted && inputOps.has(op))
        throw new Error('Nodsky stopped before this input could run.');
      if (meta.runId && active && meta.runId !== active)
        throw new Error('STOPPED: This request belongs to a superseded Nodsky run.');
      if (!active) return undefined;
      sample();
      if (!active) throw new Error('Nodsky stopped because you moved the pointer.');
      if (!pointerOps.has(op)) return undefined;
      const startEpoch = epoch;
      const hasCorridor =
        meta.start &&
        meta.end &&
        Number.isFinite(meta.start.x) &&
        Number.isFinite(meta.start.y) &&
        Number.isFinite(meta.end.x) &&
        Number.isFinite(meta.end.y);
      if (hasCorridor) {
        activePath = { start: meta.start, end: meta.end, tolerance: meta.tolerance ?? 18 };
      } else {
        moving++;
      }
      return () => {
        if (hasCorridor) {
          activePath = undefined;
        } else {
          moving = Math.max(0, moving - 1);
        }
        if (active && epoch === startEpoch) resetWatcher();
      };
    },
    dispose() {
      epoch++;
      interrupted = false;
      disarm();
      if (registered) shortcuts.unregister(summon);
      registered = false;
    },
  };
}
