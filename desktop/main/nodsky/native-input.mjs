import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { windowsTyping } from './input-guard.mjs';

const mac = process.platform === 'darwin';
const require = createRequire(import.meta.url);

const keyTable = {
  enter: [36, 13],
  return: [36, 13],
  tab: [48, 9],
  space: [49, 32],
  escape: [53, 27],
  esc: [53, 27],
  backspace: [51, 8],
  delete: [117, 46],
  del: [117, 46],
  left: [123, 37],
  right: [124, 39],
  down: [125, 40],
  up: [126, 38],
  home: [115, 36],
  end: [119, 35],
  pageup: [116, 33],
  pagedown: [121, 34],
  primary: [55, 17],
  cmd: [55, 91],
  command: [55, 91],
  meta: [55, 91],
  ctrl: [59, 17],
  control: [59, 17],
  shift: [56, 16],
  alt: [58, 18],
  opt: [58, 18],
  option: [58, 18],
  '-': [27, 189],
  '=': [24, 187],
  ',': [43, 188],
  '.': [47, 190],
  '/': [44, 191],
  ';': [41, 186],
  "'": [39, 222],
  '\\': [42, 220],
  '`': [50, 192],
  '[': [33, 219],
  ']': [30, 221],
  f1: [122, 112],
  f2: [120, 113],
  f3: [99, 114],
  f4: [118, 115],
  f5: [96, 116],
  f6: [97, 117],
  f7: [98, 118],
  f8: [100, 119],
  f9: [101, 120],
  f10: [109, 121],
  f11: [103, 122],
  f12: [111, 123],
};

[
  0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6,
].forEach((code, index) => (keyTable[String.fromCharCode(97 + index)] = [code, 65 + index]));
[29, 18, 19, 20, 21, 23, 22, 26, 28, 25].forEach(
  (code, index) => (keyTable[String(index)] = [code, 48 + index]),
);

const macModifiers = {
  primary: 1 << 20,
  cmd: 1 << 20,
  command: 1 << 20,
  meta: 1 << 20,
  shift: 1 << 17,
  ctrl: 1 << 18,
  control: 1 << 18,
  alt: 1 << 19,
  opt: 1 << 19,
  option: 1 << 19,
};

export function createQuartzDriver(koffi, platform) {
  const isMac = platform === 'darwin';
  const lib = koffi.load(
    '/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices',
  );
  const pointType = koffi.struct('NodskyCGPoint', { x: 'double', y: 'double' });
  const createMouse = lib.func('CGEventCreateMouseEvent', 'void *', [
    'void *',
    'int',
    pointType,
    'int',
  ]);
  const createWheel = lib.func('void *CGEventCreateScrollWheelEvent(void *, int, uint32_t, ...)');
  const createKeyboard = lib.func('void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)');
  const setUnicode = lib.func(
    'void CGEventKeyboardSetUnicodeString(void *, unsigned long, const void *)',
  );
  const setFlags = lib.func('void CGEventSetFlags(void *, uint64_t)');
  const setIntField = lib.func('void CGEventSetIntegerValueField(void *, int, int64_t)');
  const postEvent = lib.func('void CGEventPost(int, void *)');
  const release = lib.func('void CFRelease(void *)');
  const idleSeconds = lib.func('double CGEventSourceSecondsSinceLastEventType(int, uint32_t)');
  const emit = (event) => {
    if (!event) throw new Error('ACTION_FAILED: macOS failed to create input event.');
    postEvent(0, event);
    release(event);
  };
  const buttonSpec = (button) =>
    button === 'right'
      ? { down: 3, up: 4, drag: 7, code: 1 }
      : button === 'middle'
        ? { down: 25, up: 26, drag: 27, code: 2 }
        : { down: 1, up: 2, drag: 6, code: 0 };
  const modifierMask = (modifiers = []) =>
    modifiers.reduce((mask, name) => mask | (macModifiers[String(name).toLowerCase()] ?? 0), 0);
  const driver = {
    backend: 'koffi-quartz',
    typing: () => idleSeconds(1, 10) < 0.032,
    move(point) {
      emit(createMouse(null, 5, { x: Math.round(point.x), y: Math.round(point.y) }, 0));
    },
    click(point, button = 'left', count = 1, modifiers = []) {
      const target = { x: Math.round(point.x), y: Math.round(point.y) };
      const spec = buttonSpec(button);
      const mask = modifierMask(modifiers);
      for (let index = 1; index <= count; index++)
        for (const eventType of [spec.down, spec.up]) {
          const event = createMouse(null, eventType, target, spec.code);
          setIntField(event, 1, index);
          if (mask) setFlags(event, mask);
          emit(event);
        }
    },
    async drag(
      from,
      to,
      {
        points,
        button = 'left',
        modifiers = [],
        durationMs = 280,
        dropDelayMs = 80,
        check,
        signal,
      } = {},
    ) {
      const spec = buttonSpec(button);
      const mask = modifierMask(modifiers);
      const vertices = (points?.length >= 2 ? points : [from, to]).map((point) => ({
        x: Math.round(point.x),
        y: Math.round(point.y),
      }));
      const segments = vertices.slice(1).map((end, i) => {
        const start = vertices[i];
        return { start, end, length: Math.hypot(end.x - start.x, end.y - start.y) };
      });
      const total = segments.reduce((sum, segment) => sum + segment.length, 0);
      if (!total || !Number.isFinite(total))
        throw new Error('INVALID: Choose distinct points for a drag.');
      const samples = Math.min(160, Math.max(4, Math.ceil(durationMs / 12), Math.ceil(total / 6)));
      const pathPoints = [vertices[0]];
      for (const { start, end, length } of segments) {
        const count = Math.ceil((samples * length) / total);
        for (let i = 1; i <= count; i++) {
          const point = {
            x: Math.round(start.x + ((end.x - start.x) * i) / count),
            y: Math.round(start.y + ((end.y - start.y) * i) / count),
          };
          const last = pathPoints.at(-1);
          if (point.x !== last.x || point.y !== last.y) pathPoints.push(point);
        }
      }
      const start = pathPoints[0];
      const emitMouse = (eventType, point, dx = 0, dy = 0) => {
        const event = createMouse(null, eventType, point, spec.code);
        setIntField(event, 1, 1);
        if (mask) setFlags(event, mask);
        if (dx) setIntField(event, 4, Math.round(dx));
        if (dy) setIntField(event, 5, Math.round(dy));
        emit(event);
      };
      signal?.throwIfAborted();
      await check?.(start);
      emit(createMouse(null, 5, start, 0));
      await delay(25);
      let held = false;
      let prev = start;
      try {
        signal?.throwIfAborted();
        await check?.(start);
        emitMouse(spec.down, start, 0, 0);
        held = true;
        await delay(20);
        const started = performance.now();
        for (let index = 1; index < pathPoints.length; index++) {
          const remaining =
            started + (durationMs * index) / (pathPoints.length - 1) - performance.now();
          if (remaining > 0) await delay(remaining, undefined, { signal });
          signal?.throwIfAborted();
          const point = {
            x: Math.round(pathPoints[index].x),
            y: Math.round(pathPoints[index].y),
          };
          await check?.(point);
          emitMouse(spec.drag, point, point.x - prev.x, point.y - prev.y);
          prev = point;
        }
        if (dropDelayMs > 0) await delay(dropDelayMs);
      } finally {
        if (held) emitMouse(spec.up, prev, 0, 0);
      }
    },
    scroll(dy = 0, dx = 0, modifiers = []) {
      const mask = modifierMask(modifiers);
      const event =
        dx !== 0
          ? createWheel(null, 0, 2, 'int', -Math.round(dy), 'int', -Math.round(dx))
          : createWheel(null, 0, 1, 'int', -Math.round(dy));
      if (mask) setFlags(event, mask);
      emit(event);
    },
    key(code, down, mask) {
      const event = createKeyboard(null, code, down);
      setFlags(event, mask);
      emit(event);
    },
    async type(value, { check, signal, chunkSize = 12 } = {}) {
      for (const chunk of String(value).match(new RegExp(`.{1,${chunkSize}}`, 'gsu')) ?? []) {
        signal?.throwIfAborted();
        await check?.();
        for (const down of [true, false]) {
          const event = createKeyboard(null, 0, down);
          setFlags(event, 0);
          setUnicode(event, chunk.length, Buffer.from(chunk, 'utf16le'));
          emit(event);
        }
      }
    },
    press(value) {
      const chord = String(value)
        .toLowerCase()
        .split('+')
        .map((part) => part.trim())
        .filter(Boolean);
      if (
        !chord.length ||
        chord.length > 5 ||
        chord.some(
          (name, index) =>
            !Object.hasOwn(keyTable, name) ||
            (index < chord.length - 1 && !Object.hasOwn(macModifiers, name)),
        )
      )
        throw new Error(`INVALID: Unsupported shortcut ${String(value)}.`);
      let mask = 0;
      const held = [];
      try {
        for (const name of chord) {
          mask = mask | (macModifiers[name] ?? 0);
          driver.key(keyTable[name][isMac ? 0 : 1], true, mask);
          held.unshift(name);
        }
      } finally {
        for (const name of held) {
          mask = mask & ~(macModifiers[name] ?? 0);
          driver.key(keyTable[name][isMac ? 0 : 1], false, mask);
        }
      }
    },
  };
  return driver;
}

function createWindowsDriver(koffi) {
  const lib = koffi.load('user32.dll');
  const setPos = lib.func('int SetCursorPos(int, int)');
  const mouse = lib.func('void mouse_event(uint32_t, uint32_t, uint32_t, uint32_t, uintptr_t)');
  const send = lib.func('uint32_t SendInput(uint32_t, const void *, int)');
  const held = lib.func('int16_t GetAsyncKeyState(int)');
  const extended = new Set([33, 34, 35, 36, 37, 38, 39, 40, 46]);
  const sendKey = (code, down, unicode = false) => {
    const buffer = Buffer.alloc(40);
    buffer.writeUInt32LE(1);
    buffer.writeUInt16LE(code, unicode ? 10 : 8);
    buffer.writeUInt32LE((unicode ? 4 : extended.has(code) ? 1 : 0) | (down ? 0 : 2), 12);
    if (!send(1, buffer, 40)) throw new Error('ACTION_FAILED: Windows blocked input.');
  };
  const driver = {
    backend: 'koffi-win32',
    typing: () => windowsTyping(held),
    move(point) {
      if (!setPos(point.x, point.y))
        throw new Error('ACTION_FAILED: Windows could not move the pointer.');
    },
    click(_point, button = 'left', count = 1) {
      const flag = button === 'right' ? 8 : button === 'middle' ? 32 : 2;
      for (let index = 0; index < count; index++) {
        mouse(flag, 0, 0, 0, 0);
        mouse(flag * 2, 0, 0, 0, 0);
      }
    },
    scroll(dy = 0) {
      mouse(2048, 0, 0, -Math.round(dy) >>> 0, 0);
    },
    key: (code, down) => sendKey(code, down),
    async type(value, { check, signal } = {}) {
      for (let index = 0; index < String(value).length; index++) {
        signal?.throwIfAborted();
        if (index % 12 === 0) await check?.();
        const code = String(value).charCodeAt(index);
        for (const down of [true, false]) sendKey(code, down, true);
      }
    },
    press(value) {
      const chord = String(value)
        .toLowerCase()
        .split('+')
        .map((part) => part.trim())
        .filter(Boolean);
      if (
        !chord.length ||
        chord.length > 5 ||
        chord.some(
          (name, index) =>
            !Object.hasOwn(keyTable, name) ||
            (index < chord.length - 1 && !Object.hasOwn(macModifiers, name)),
        )
      )
        throw new Error(`INVALID: Unsupported shortcut ${String(value)}.`);
      const heldKeys = [];
      try {
        for (const name of chord) {
          driver.key(keyTable[name][1], true);
          heldKeys.unshift(name);
        }
      } finally {
        for (const name of heldKeys) driver.key(keyTable[name][1], false);
      }
    },
  };
  return driver;
}

export function loadNativeInput(platform = process.platform) {
  if (platform !== 'darwin' && platform !== 'win32') return null;
  try {
    const koffi = require('koffi');
    return platform === 'darwin' ? createQuartzDriver(koffi, platform) : createWindowsDriver(koffi);
  } catch {
    return null;
  }
}

export async function movePointerWithEasing(
  driver,
  from,
  to,
  { slow = false, check, signal } = {},
) {
  const moved = from.x !== to.x || from.y !== to.y;
  const frames = slow && moved ? 16 : 1;
  let current = from;
  for (let index = 1; index <= frames; index++) {
    signal?.throwIfAborted();
    current = {
      x: Math.round(from.x + ((to.x - from.x) * index) / frames),
      y: Math.round(from.y + ((to.y - from.y) * index) / frames),
    };
    await check?.(current);
    driver.move(current);
    if (frames > 1) await delay(12);
  }
  return current;
}

export const isMacPlatform = mac;
