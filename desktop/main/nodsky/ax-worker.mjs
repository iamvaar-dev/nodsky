import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { parentPort } from 'node:worker_threads';
import { cleanName } from './control-map.mjs';

const require = createRequire(import.meta.url);

const roles = new Map([
  ['AXButton', 'button'],
  ['AXMenuButton', 'button'],
  ['AXDisclosureTriangle', 'button'],
  ['AXLink', 'link'],
  ['AXTextField', 'textfield'],
  ['AXTextArea', 'textarea'],
  ['AXComboBox', 'combobox'],
  ['AXSearchField', 'searchfield'],
  ['AXPopUpButton', 'popup'],
  ['AXCheckBox', 'checkbox'],
  ['AXTab', 'tab'],
  ['AXTabButton', 'tab'],
  ['AXRadioButton', 'radio'],
  ['AXMenuItem', 'menuitem'],
  ['AXSwitch', 'switch'],
]);

const containers = new Set([
  'AXGroup',
  'AXLayoutArea',
  'AXLayoutItem',
  'AXBrowser',
  'AXListItem',
  'AXHeading',
  'AXToolbar',
  'AXWebArea',
  'AXScrollArea',
  'AXSplitGroup',
  'AXTabGroup',
  'AXRadioGroup',
  'AXSheet',
  'AXDrawer',
  'AXPopover',
  'AXList',
  'AXTable',
  'AXOutline',
  'AXRow',
  'AXCell',
  'AXGrid',
  'AXMenu',
]);

const matchFields = ['id', 'role', 'name', 'x', 'y', 'width', 'height'];
const sameControl = (a, b) => matchFields.every((key) => a[key] === b?.[key]);

export function createMacAxAdapter(lib, cfLib) {
  const bind = (prototype) => lib.func(prototype);
  const trusted = bind('bool AXIsProcessTrusted(void)');
  const system = bind('void *AXUIElementCreateSystemWide(void)');
  const getPid = bind('int AXUIElementGetPid(void *, _Out_ int *)');
  const setTimeout = bind('int AXUIElementSetMessagingTimeout(void *, float)');
  const copyAttr = bind('int AXUIElementCopyAttributeValue(void *, void *, _Out_ void **)');
  const setAttr = bind('int AXUIElementSetAttributeValue(void *, void *, void *)');
  const copyMulti = bind(
    'int AXUIElementCopyMultipleAttributeValues(void *, void *, uint32_t, _Out_ void **)',
  );
  const copyChildren = bind(
    'int AXUIElementCopyAttributeValues(void *, void *, long, long, _Out_ void **)',
  );
  const copyAtPos = bind(
    'int AXUIElementCopyElementAtPosition(void *, float, float, _Out_ void **)',
  );
  const copyActions = bind('int AXUIElementCopyActionNames(void *, _Out_ void **)');
  const performAction = bind('int AXUIElementPerformAction(void *, void *)');
  const unbox = bind('bool AXValueGetValue(void *, uint32_t, void *)');
  const retain = bind('void *CFRetain(void *)');
  const release = bind('void CFRelease(void *)');
  const equal = bind('bool CFEqual(void *, void *)');
  const typeOf = bind('unsigned long CFGetTypeID(void *)');
  const boolValue = bind('bool CFBooleanGetValue(void *)');
  const stringLength = bind('long CFStringGetLength(void *)');
  const makeString = bind('void *CFStringCreateWithCString(void *, const char *, uint32_t)');
  const getString = bind('bool CFStringGetCString(void *, void *, long, uint32_t)');
  const makeArray = bind('void *CFArrayCreate(void *, void **, long, void *)');
  const arrayCount = bind('long CFArrayGetCount(void *)');
  const arrayAt = bind('void *CFArrayGetValueAtIndex(void *, long)');
  const elementType = bind('unsigned long AXUIElementGetTypeID(void)')();
  const arrayType = bind('unsigned long CFArrayGetTypeID(void)')();
  const stringType = bind('unsigned long CFStringGetTypeID(void)')();
  const booleanType = bind('unsigned long CFBooleanGetTypeID(void)')();
  const valueType = bind('unsigned long AXValueGetTypeID(void)')();
  const utf8 = 0x08000100;
  let cfTrue = null;
  if (cfLib) {
    try {
      const dataCreate = cfLib.func('void *CFDataCreate(void *, const uint8_t *, long)');
      const plistCreate = cfLib.func(
        'void *CFPropertyListCreateWithData(void *, void *, unsigned long, _Out_ unsigned long *, _Out_ void **)',
      );
      const xml = Buffer.from('<plist version="1.0"><true/></plist>');
      const data = dataCreate(null, xml, xml.length);
      if (data) {
        const format = [0];
        const err = [null];
        const parsed = plistCreate(null, data, 0, format, err);
        release(data);
        if (parsed && typeOf(parsed) === booleanType) cfTrue = parsed;
      }
    } catch {
      cfTrue = null;
    }
  }
  const enhancedPids = new Set();

  function readString(ref) {
    if (!ref || typeOf(ref) !== stringType) return '';
    const length = stringLength(ref);
    if (length <= 0 || length > 2048) return '';
    const buffer = Buffer.alloc(length * 4 + 4);
    if (!getString(ref, buffer, buffer.length, utf8)) return '';
    const end = buffer.indexOf(0);
    return buffer.toString('utf8', 0, end === -1 ? buffer.length : end);
  }

  function readFlag(ref) {
    return ref != null && typeOf(ref) === booleanType ? boolValue(ref) : null;
  }

  function readPid(el) {
    const out = [0];
    return el && typeOf(el) === elementType && !getPid(el, out) ? out[0] : 0;
  }

  function readBounds(position, size) {
    const point = new Float64Array(2);
    const extent = new Float64Array(2);
    if (
      !position ||
      !size ||
      typeOf(position) !== valueType ||
      typeOf(size) !== valueType ||
      !unbox(position, 1, point) ||
      !unbox(size, 2, extent)
    )
      return null;
    const [x, y] = point;
    const [width, height] = extent;
    return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0
      ? { x, y, width, height }
      : null;
  }

  let saved;
  function dispose() {
    if (!saved) return;
    for (const { el } of saved.items) release(el);
    release(saved.win);
    saved = undefined;
  }

  function withSession(timeoutMs, signal, fn) {
    const deadline = performance.now() + timeoutMs;
    const owned = [];
    const keys = new Map();
    const check = () => {
      if (signal?.aborted || performance.now() >= deadline) throw new Error('AX cancelled');
    };
    const own = (ref) => {
      if (!ref) throw new Error('Missing AX result');
      owned.push(ref);
      return ref;
    };
    const key = (name) => {
      if (!keys.has(name)) keys.set(name, own(makeString(null, name, utf8)));
      return keys.get(name);
    };
    const copy = (fnCall, el, ...args) => {
      check();
      const out = [null];
      if (fnCall(el, ...args, out)) return null;
      return own(out[0]);
    };
    const read = (el, ...names) => {
      const id = names.join();
      if (!keys.has(id)) keys.set(id, own(makeArray(null, names.map(key), names.length, null)));
      const values = copy(copyMulti, el, keys.get(id), 0);
      if (!values || typeOf(values) !== arrayType || arrayCount(values) !== names.length) return [];
      return names.map((_, index) => arrayAt(values, index));
    };
    try {
      check();
      if (!trusted()) return null;
      const desktop = own(system());
      return fn({ check, own, key, copy, read, desktop, deadline });
    } catch {
      return null;
    } finally {
      while (owned.length) release(owned.pop());
    }
  }

  function focusedMeta(signal) {
    return withSession(160, signal, ({ copy, read, key, desktop }) => {
      const app = copy(copyAttr, desktop, key('AXFocusedApplication'));
      const owner = readPid(app);
      if (owner <= 0 || setTimeout(app, 0.04)) return null;
      const own = owner === process.pid;
      const [win, focusedEl] = read(app, 'AXFocusedWindow', 'AXFocusedUIElement');
      let secure = false;
      let focusedRole = '';
      let focusedLabel = '';
      if (focusedEl && readPid(focusedEl) === owner && !setTimeout(focusedEl, 0.04)) {
        const [role, subrole, elTitle, elDesc] = read(
          focusedEl,
          'AXRole',
          'AXSubrole',
          'AXTitle',
          'AXDescription',
        );
        const roleStr = readString(role);
        const subStr = readString(subrole);
        secure = /secure|password/i.test(roleStr) || /secure|password/i.test(subStr);
        focusedRole = roles.get(roleStr) || roleStr.replace(/^AX/, '').toLowerCase();
        if (!secure) focusedLabel = cleanName(readString(elTitle) || readString(elDesc));
      }
      if (!win || readPid(win) !== owner || setTimeout(win, 0.04))
        return {
          pid: owner,
          own,
          secure,
          windowTitle: '',
          documentUrl: '',
          focusedRole,
          focusedLabel,
        };
      const [title, doc, pos, size] = read(win, 'AXTitle', 'AXDocument', 'AXPosition', 'AXSize');
      return {
        pid: owner,
        own,
        secure,
        windowTitle: cleanName(readString(title)),
        documentUrl: readString(doc),
        bounds: readBounds(pos, size),
        focusedRole,
        focusedLabel,
      };
    });
  }

  function hitTest(target, signal) {
    const x = Number(target?.x);
    const y = Number(target?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return withSession(120, signal, ({ copy, read, desktop }) => {
      const top = copy(copyAtPos, desktop, x, y);
      if (!top) return null;
      const owner = readPid(top);
      if (owner <= 0 || setTimeout(top, 0.04)) return null;
      const [role, subrole, title, description, win] = read(
        top,
        'AXRole',
        'AXSubrole',
        'AXTitle',
        'AXDescription',
        'AXWindow',
      );
      const roleName = readString(role);
      const subName = readString(subrole);
      const label = (readString(title) || readString(description)).slice(0, 200);
      let windowTitle = '';
      let windowBounds = null;
      let documentUrl = '';
      if (win && readPid(win) === owner && !setTimeout(win, 0.04)) {
        const [winTitle, doc, pos, size] = read(
          win,
          'AXTitle',
          'AXDocument',
          'AXPosition',
          'AXSize',
        );
        windowTitle = readString(winTitle);
        documentUrl = readString(doc);
        windowBounds = readBounds(pos, size);
      }
      return {
        pid: owner,
        role: roleName,
        subrole: subName,
        label,
        secure: /secure|password/i.test(roleName) || /secure|password/i.test(subName),
        windowTitle,
        documentUrl,
        windowBounds,
      };
    });
  }

  function runSnapshotOrAction(target, press, signal) {
    const reading = target === null;
    const fail = reading ? null : false;
    const previousSnapshot = saved;
    const result = withSession(
      reading ? 280 : 240,
      signal,
      ({ check, copy, read, key, desktop, deadline }) => {
        let axActivated = false;
        const focus = (allowEnhance = false) => {
          const app = copy(copyAttr, desktop, key('AXFocusedApplication'));
          const owner = readPid(app);
          if (owner <= 0 || owner === process.pid || setTimeout(app, 0.04)) return null;
          if (allowEnhance && cfTrue && !enhancedPids.has(owner)) {
            enhancedPids.add(owner);
            try {
              setAttr(app, key('AXEnhancedUserInterface'), cfTrue);
              setAttr(app, key('AXManualAccessibility'), cfTrue);
              axActivated = true;
            } catch {}
          }
          const [front, hidden, win] = read(app, 'AXFrontmost', 'AXHidden', 'AXFocusedWindow');
          if (
            readFlag(front) !== true ||
            readFlag(hidden) !== false ||
            readPid(win) !== owner ||
            setTimeout(win, 0.04)
          )
            return null;
          const [role, minimized, pos, size] = read(
            win,
            'AXRole',
            'AXMinimized',
            'AXPosition',
            'AXSize',
          );
          const rect = readBounds(pos, size);
          if (!rect || readString(role) !== 'AXWindow' || readFlag(minimized)) return null;
          return { win, owner, rect };
        };
        const active = focus(reading);
        if (!active) return fail;
        const { win, owner, rect } = active;
        const current = saved && saved.owner === owner && equal(saved.win, win);
        const stillFocused = () => {
          const latest = focus();
          return (
            latest?.owner === owner &&
            equal(latest.win, win) &&
            Object.keys(rect).every((field) => rect[field] === latest.rect[field])
          );
        };
        const hitMatches = (el, px, py) => {
          let cursor = copy(copyAtPos, desktop, px, py);
          if (!cursor) return false;
          for (let hop = 0; hop < 4 && cursor; hop++) {
            if (equal(el, cursor)) return true;
            if (readPid(cursor) !== owner || setTimeout(cursor, 0.04)) return false;
            const [kind, parent] = read(cursor, 'AXRole', 'AXParent');
            if (
              !['AXStaticText', 'AXImage', 'AXGroup'].includes(readString(kind)) ||
              !parent ||
              readPid(parent) !== owner
            )
              return false;
            cursor = parent;
          }
          return false;
        };
        const inspect = (el, enqueue) => {
          if (readPid(el) !== owner || setTimeout(el, 0.04)) return null;
          const [kind, sub, hidden, enabled] = read(
            el,
            'AXRole',
            'AXSubrole',
            'AXHidden',
            'AXEnabled',
          );
          const role = readString(kind);
          const subrole = readString(sub);
          if (readFlag(hidden) || readFlag(enabled) === false || /secure|password/i.test(subrole))
            return null;
          if (containers.has(role)) {
            enqueue?.(el, role);
            return null;
          }
          if (!roles.has(role) || (readFlag(enabled) !== true && role !== 'AXLink')) return null;
          const [parent, pos, size, title, description, focused, selected, placeholder] = read(
            el,
            'AXWindow',
            'AXPosition',
            'AXSize',
            'AXTitle',
            'AXDescription',
            'AXFocused',
            'AXSelected',
            'AXPlaceholderValue',
          );
          if (readPid(parent) !== owner || !equal(win, parent)) return null;
          const box = readBounds(pos, size);
          if (!box) return null;
          if (
            box.x < rect.x ||
            box.x + box.width > rect.x + rect.width ||
            box.y < rect.y ||
            box.y + box.height > rect.y + rect.height
          )
            return null;
          const name = cleanName(
            readString(title) || readString(description) || readString(placeholder),
          );
          if (!name) return null;
          if (!hitMatches(el, box.x + box.width / 2, box.y + box.height / 2)) return null;
          const canonical =
            subrole === 'AXSwitch' ? 'switch' : subrole === 'AXTabButton' ? 'tab' : roles.get(role);
          return {
            role: canonical,
            name,
            ...box,
            focused: readFlag(focused) === true,
            selected: readFlag(selected) === true,
          };
        };
        if (!reading) {
          if (!current || saved.used || target?.window !== saved.id) return false;
          const item = saved.items.find(({ control }) => sameControl(control, target.control));
          if (!item || (press && item.control.role !== 'button')) return false;
          const { el, control } = item;
          const action = key('AXPress');
          if (control.role === 'button') {
            const list = copy(copyActions, el);
            if (!list || typeOf(list) !== arrayType || arrayCount(list) > 64) return false;
            let supported = false;
            for (let index = 0; index < arrayCount(list); index++)
              if (equal(arrayAt(list, index), action)) supported = true;
            if (!supported) return false;
          }
          const live = inspect(el);
          if (!live || !sameControl({ id: control.id, ...live }, control) || !stillFocused())
            return false;
          if (press) saved.used = true;
          check();
          return !press || performAction(el, action) === 0;
        }
        const queue = [];
        const items = [];
        const enqueue = (el, path = []) => {
          const room = 900 - queue.length;
          if (room <= 0) return;
          const visibleList = copy(copyChildren, el, key('AXVisibleChildren'), 0, room);
          const list =
            visibleList && typeOf(visibleList) === arrayType && arrayCount(visibleList) > 0
              ? visibleList
              : copy(copyChildren, el, key('AXChildren'), 0, room);
          if (!list || typeOf(list) !== arrayType) return;
          for (let index = 0; index < Math.min(room, arrayCount(list)); index++)
            queue.push({ el: arrayAt(list, index), path });
        };
        enqueue(win);
        for (const [index, { el, path }] of queue.entries()) {
          if (items.length >= 120 || performance.now() > deadline - 30) break;
          const data = inspect(el, (node, role) =>
            enqueue(node, [...path, { role: role.slice(2), index }]),
          );
          if (!data || items.some((entry) => equal(entry.el, el))) continue;
          const previous = current && saved.items.find((entry) => equal(entry.el, el));
          items.push({
            el,
            control: { id: previous?.control.id ?? randomUUID(), ...data, path },
          });
        }
        if (!stillFocused()) return null;
        check();
        const id = current ? saved.id : randomUUID();
        dispose();
        saved = { owner, id, win: retain(win), items };
        for (const entry of items) retain(entry.el);
        return {
          window: id,
          pid: owner,
          bounds: rect,
          controls: items.map(({ control }) => ({ ...control })),
          ...(axActivated ? { axActivated: true } : {}),
        };
      },
    );
    if (reading && saved === previousSnapshot) dispose();
    return result ?? fail;
  }

  function checkField(target, signal) {
    const expectedValue = typeof target?.expectedValue === 'string' ? target.expectedValue : null;
    if (expectedValue === null) return { checked: false, reason: 'invalid_expected' };
    return withSession(160, signal, ({ copy, read, key, desktop }) => {
      const app = copy(copyAttr, desktop, key('AXFocusedApplication'));
      const owner = readPid(app);
      if (owner <= 0 || owner === process.pid || setTimeout(app, 0.04)) {
        return { checked: false, reason: 'no_focus' };
      }
      const focusedEl = copy(copyAttr, app, key('AXFocusedUIElement'));
      if (!focusedEl || readPid(focusedEl) !== owner || setTimeout(focusedEl, 0.04)) {
        return { checked: false, reason: 'no_focus' };
      }
      const [role, subrole, elTitle, elDesc, elValue] = read(
        focusedEl,
        'AXRole',
        'AXSubrole',
        'AXTitle',
        'AXDescription',
        'AXValue',
      );
      const roleStr = readString(role);
      const subStr = readString(subrole);
      const secure = /secure|password/i.test(roleStr) || /secure|password/i.test(subStr);
      if (secure) return { checked: false, secure: true };
      const focusedRole = roles.get(roleStr) || roleStr.replace(/^AX/, '').toLowerCase();
      if (!['AXTextField', 'AXTextArea', 'AXComboBox', 'AXSearchField'].includes(roleStr)) {
        return { checked: false, reason: 'not_text_field', role: focusedRole };
      }
      if (!elValue || typeOf(elValue) !== stringType) {
        return { checked: false, reason: 'no_string_value', role: focusedRole };
      }
      const actual = readString(elValue);
      const expectedTrimmed = expectedValue.trim();
      const actualTrimmed = actual.trim();
      return {
        checked: true,
        match: actual === expectedValue || actualTrimmed === expectedTrimmed,
        empty: actualTrimmed.length === 0,
        actualLength: actual.length,
        role: focusedRole,
        label: cleanName(readString(elTitle) || readString(elDesc)),
      };
    });
  }

  return {
    snapshot: ({ signal } = {}) => runSnapshotOrAction(null, false, signal),
    matches: (target) => runSnapshotOrAction(target ?? {}, false, target?.signal),
    press: (target) => runSnapshotOrAction(target ?? {}, true, target?.signal),
    hitTest: (target) => hitTest(target, target?.signal),
    focusedMeta: ({ signal } = {}) => focusedMeta(signal),
    checkField: (target) => checkField(target, target?.signal),
    dispose,
  };
}

if (parentPort) {
  let adapter;
  if (process.platform === 'darwin') {
    try {
      const koffi = require('koffi');
      const lib = koffi.load(
        '/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices',
      );
      const cfLib = koffi.load(
        '/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation',
      );
      adapter = createMacAxAdapter(lib, cfLib);
      process.once('exit', adapter.dispose);
    } catch {
      adapter = null;
    }
  }
  parentPort.on('message', async ({ id, method, target, aborted }) => {
    if (method === 'close') {
      adapter?.dispose?.();
      parentPort.close();
      return;
    }
    if (!adapter || typeof adapter[method] !== 'function') {
      parentPort.postMessage({ id, result: null });
      return;
    }
    try {
      const signal = {
        get aborted() {
          return Atomics.load(aborted, 0) !== 0;
        },
      };
      const result = !signal.aborted ? await adapter[method]({ ...target, signal }) : null;
      parentPort.postMessage({ id, result });
    } catch {
      parentPort.postMessage({ id, result: null });
    }
  });
}
