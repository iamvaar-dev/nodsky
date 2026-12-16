import { latestWallpaper } from './nodsky/wallpaper.mjs';
import { wallpaperMode } from '../../src/shared/nodsky-rules.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  access,
  chmod,
  constants,
  mkdir,
  open,
  readdir,
  readFile,
  readlink,
  rm,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  buildFrameRecord,
  computeChangedRect,
  createFrameCache,
  normalizedToScreenPoint,
  pngSize,
  pointInBounds,
  toDataUrl,
} from './nodsky/capture.mjs';
import {
  isBlockedLocalBundle,
  isDangerousLocalKey,
  isDangerousLocalLabel,
  isSystemShortcutLocal,
  normalizeLocalShortcut,
} from '../../src/shared/nodsky-rules.mjs';
import { controlHints, controlMap, rankedControls } from './nodsky/control-map.mjs';
import { movePointerWithEasing } from './nodsky/native-input.mjs';
import { patchMatches } from './nodsky/patch-guard.mjs';

const answerMs = 30_000;
const ref = /^@[a-z0-9]{6,32}:e\d{1,7}$/;
const windowId = /^[A-Za-z0-9:._-]{1,200}$/;
const appName = /^[^\0\r\n]{1,200}$/;
const keys = /^[a-z0-9+.,\-=/ ]{1,40}$/i;
const focusRefusal =
  /focus fallback is denied|no verified focused element|focus could not be confirmed|physical input is disabled|requires --headed|requires focus permission/i;
const unready = (error) =>
  error.kind === 'deadline' ||
  /has not published its accessibility tree|tree is still thin/i.test(error.message);
const needsFocus = (error) =>
  focusRefusal.test(error.message) ||
  (error.delivery === 'not_delivered' &&
    (error.kind === 'actionability_timeout' || unready(error)));
const activation = ['focused', 'hovered', 'disabled'];
const pasteRoles = new Set(['scrollarea', 'webarea', 'group', 'document']);
const appSteps = new Set([
  'open',
  'snapshot',
  'inspect',
  'find',
  'screenshot',
  'press',
  'double_click',
  'right_click',
  'hover',
  'scroll',
  'drag',
  'focus',
  'select',
  'set_value',
  'type',
  'key',
  'click_at',
  'hover_at',
  'drag_at',
  'scroll_at',
  'window_action',
  'copy_region',
  'annotate',
]);
const chromiumFrameworks =
  /Electron Framework|Chromium|Chrome Framework|Edge Framework|Brave Browser Framework/i;
const passedEnvironment = [
  'HOME',
  'PATH',
  'LANG',
  'DBUS_SESSION_BUS_ADDRESS',
  'AT_SPI_BUS_ADDRESS',
  'DISPLAY',
  'XAUTHORITY',
  'WAYLAND_DISPLAY',
  'XDG_RUNTIME_DIR',
  'XDG_DATA_HOME',
  'XDG_DATA_DIRS',
  'XDG_SESSION_TYPE',
  'XDG_CURRENT_DESKTOP',
  'SystemRoot',
  'SystemDrive',
  'windir',
  'USERPROFILE',
  'TEMP',
  'TMP',
  'LOCALAPPDATA',
  'APPDATA',
  'PATHEXT',
  'ComSpec',
];
const desktopId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/;
const programName = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,99}$/;
const refusedCategories = /(^|;)(Settings|System|FileManager|Security)(;|$)/;

const isFocused = (node) =>
  node.states?.includes('focused') && !['window', 'dialog'].includes(node.role);

function focusClaims(tree) {
  const claims = new Map();
  const visit = (node, list) => {
    const own = listRoles.has(node.role) ? node : list;
    const claim = own ?? node;
    if (isFocused(node)) claims.set(claim, claims.has(claim) ? claim : node);
    node.children?.forEach((child) => visit(child, own));
  };
  visit(tree);
  return claims;
}

function secure(node) {
  return node.states?.includes('secure') || /secure|password/i.test(node.role ?? '');
}

function secureFocus(node) {
  return Boolean(
    node &&
    ((secure(node) && node.states?.includes('focused')) || node.children?.some(secureFocus)),
  );
}

const listRoles = new Set([
  'list',
  'listbox',
  'table',
  'outline',
  'grid',
  'tree',
  'treegrid',
  'menu',
]);
const listLimit = 20;
const contextChars = 12_000;
const deadline = ['--timeout-ms', '25000'];

const emptyGroup = (node) =>
  node.role === 'group' &&
  !node.name &&
  node.value == null &&
  !node.states?.length &&
  !node.children?.length &&
  !Object.keys(node).some((key) =>
    ['description', 'hint', 'placeholder', 'native_id', 'secure'].includes(key),
  );

function inspectResult(data, menu = false, target) {
  if (data.complete !== true || !data.tree || data.truncated || data.identity_unproven)
    throw new Error(
      'POLICY_DENIED: Nod could not read the complete window, so this step did not run.',
    );
  const isTarget = (node) =>
    Boolean(target) && node.role === target.role && (node.name ?? '') === target.name;
  const relevance = new WeakMap();
  const relevant = (node) => {
    if (!relevance.has(node))
      relevance.set(
        node,
        Boolean(
          node.states?.includes('selected') ||
          isTarget(node) ||
          holders.has(node) ||
          node.children?.some(relevant),
        ),
      );
    return relevance.get(node);
  };
  let trimmed = false;
  let found = 0;
  let targetNode;
  let focusNode;
  const selected = [];
  const focused = [];
  const focus = (node, path = []) => {
    if (holders.has(node))
      focused.push({ path, role: node.role ?? '', name: secure(node) ? '' : (node.name ?? '') });
    if (secure(node)) return;
    node.children?.forEach((child, index) => focus(child, [...path, index]));
  };
  const walk = (node, inFocus = false) => {
    if (node.subtree_truncated || (node.children_count ?? 0) > (node.children?.length ?? 0))
      throw new Error('POLICY_DENIED: Part of the window is missing, so this step did not run.');
    if (secure(node)) return { role: node.role ?? '', secure: true };
    if (isTarget(node)) found++;
    const all = node.children ?? [];
    const kept = listRoles.has(node.role) && all.length > listLimit ? all.filter(relevant) : all;
    const more = kept.length < all.length;
    if (more) trimmed = true;
    const read = {
      role: node.role ?? '',
      name: node.name ?? '',
      value: node.value ?? null,
      ...Object.fromEntries(
        [...described, 'native_id']
          .filter((key) => node[key] != null)
          .map((key) => [key, node[key]]),
      ),
      states: (node.states ?? []).filter((state) => !activation.includes(state)).sort(),
      ...(more ? { more: true } : {}),
      children: kept
        .map((child) => walk(child, inFocus || claims.has(node)))
        .filter((child) => !emptyGroup(child)),
    };
    if (isTarget(node)) targetNode ??= read;
    if (holders.has(node)) focusNode ??= read;
    if (inFocus && node.states?.includes('selected')) selected.push(read);
    return read;
  };
  const source = menu
    ? {
        ...data.tree,
        children: data.tree.children?.slice(2),
        children_count:
          data.tree.children_count == null ? undefined : Math.max(0, data.tree.children_count - 2),
      }
    : data.tree;
  const claims = focusClaims(source);
  const holders = new Set(claims.values());
  const tree = walk(source);
  focus(source);
  if (target && !found)
    throw new Error(
      'STALE_REF: That control is no longer in the window, so this step did not run.',
    );
  const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const placed = around(
    tree,
    targetNode ?? selected[0] ?? focusNode ?? tree,
    targetNode ? [] : selected,
  );
  const checked = placed ?? around(tree, tree);
  if (target && checked !== tree && (found > 1 || !placed))
    throw new Error(
      'POLICY_DENIED: This window is too large to check whole, and Nod could not tell which part holds that control, so this step did not run.',
    );
  return {
    context: render(checked).join('\n'),
    state: hash(checked),
    focus: hash(focused),
    focused,
    incomplete: trimmed || checked !== tree,
  };
}

const quote = (text) => JSON.stringify(String(text));
const described = ['description', 'hint', 'placeholder', 'subrole', 'role_description'];

function line(node, depth) {
  let text = `${'  '.repeat(depth)}- ${node.role || 'element'}`;
  if (node.secure) return `${text} [password, hidden]`;
  if (node.name) text += ` ${quote(node.name)}`;
  if (node.value != null) text += ` = ${quote(node.value)}`;
  for (const key of described) if (node[key] != null) text += ` ${key}: ${quote(node[key])}`;
  if (node.states?.length) text += ` (${node.states.join(', ')})`;
  if (node.more) text += ' [more not shown]';
  return text;
}

function render(node, depth = 0) {
  const inner = depth + (wrapper(node) ? 0 : 1);
  const children = (node.children ?? []).flatMap((child) => render(child, inner));
  return wrapper(node) ? children : [line(node, depth), ...children];
}

function wrapper(node) {
  return (
    ['group', ''].includes(node.role) &&
    !node.name &&
    node.value == null &&
    !node.states?.length &&
    !node.more &&
    !described.some((key) => node[key] != null)
  );
}

function around(tree, anchor, required = []) {
  const sizes = new WeakMap();
  const whole = (node, depth) => {
    const known = sizes.get(node) ?? new Map();
    sizes.set(node, known);
    if (!known.has(depth)) known.set(depth, render(node, depth).join('\n').length + 1);
    return known.get(depth);
  };
  if (whole(tree, 0) - 1 <= contextChars) return tree;
  const pathTo = (wanted) => {
    const path = [];
    const find = (node) => {
      path.push(node);
      if (node === wanted || node.children?.some(find)) return true;
      path.pop();
      return false;
    };
    return find(tree) ? path : undefined;
  };
  const path = pathTo(anchor);
  if (!path) return undefined;
  const open = new Set(path);
  const kept = new Set();
  for (const node of required) {
    const route = pathTo(node);
    if (!route) return undefined;
    route.forEach((step) => open.add(step));
    kept.add(node);
  }
  const part = (node) => {
    const shown = node.children.filter((child) => kept.has(child) || open.has(child));
    return {
      node: { ...node, ...(shown.length < node.children.length ? { more: true } : {}) },
      shown,
    };
  };
  const size = (node, depth) => {
    if (kept.has(node)) return whole(node, depth);
    const { node: self, shown } = part(node);
    const own = wrapper(self) ? 0 : line(self, depth).length + 1;
    const inner = depth + (wrapper(self) ? 0 : 1);
    return own + shown.reduce((sum, child) => sum + size(child, inner), 0);
  };
  const fits = () => size(tree, 0) - 1 <= contextChars;
  const fit = (node, backwards = false) => {
    if (kept.has(node)) return;
    kept.add(node);
    if (fits()) return;
    kept.delete(node);
    if (!node.children?.length) return;
    const opened = !open.has(node);
    open.add(node);
    if (!fits()) {
      if (opened) open.delete(node);
      return;
    }
    for (const child of backwards ? [...node.children].reverse() : node.children)
      fit(child, backwards);
  };
  fit(anchor);
  for (let depth = path.length - 1; depth > 0; depth--) {
    const siblings = path[depth - 1].children;
    const at = siblings.indexOf(path[depth]);
    const order = siblings
      .map((_, index) => index)
      .filter((index) => index !== at)
      .sort((a, b) => Math.abs(a - at) - Math.abs(b - at) || a - b);
    for (const index of order) fit(siblings[index], index < at);
  }
  const build = (node) => {
    if (kept.has(node)) return node;
    const { node: self, shown } = part(node);
    return { ...self, children: shown.map(build) };
  };
  return build(tree);
}

async function windowsProgram(path) {
  const file = await open(path).catch(() => undefined);
  if (!file) return undefined;
  try {
    const header = Buffer.alloc(1024);
    await file.read(header, 0, header.length, 0);
    const pe = header.readUInt32LE(0x3c);
    return (
      header.toString('latin1', 0, 2) === 'MZ' &&
      pe + 0x5e <= header.length &&
      header.toString('latin1', pe, pe + 4) === 'PE\0\0' &&
      header.readUInt16LE(pe + 0x5c) === 2
    );
  } finally {
    await file.close();
  }
}

function launcher(exec = '') {
  const words = [...exec.matchAll(/"((?:\\.|[^"\\])*)"|(\S+)/g)]
    .map((match) => (match[1] ?? match[2]).replace(/\\(.)/g, '$1'))
    .filter((word) => word && !/^[A-Z_]+=/.test(word));
  if (words[0] && basename(words[0]) === 'env') words.shift();
  if (words[0] && basename(words[0]) === 'flatpak' && words[1] === 'run')
    return words.slice(2).find((word) => !word.startsWith('-')) ?? 'flatpak';
  return words[0] ? basename(words[0]) : '';
}

function output(file, args) {
  return new Promise((resolve) =>
    execFile(file, args, { timeout: 5000 }, (error, stdout) => resolve(error ? '' : stdout)),
  );
}

export function createComputerHelper({
  binary,
  helper,
  home,
  presence,
  platform = process.platform,
  sandboxed = false,
  requestPermission,
  commandOutput = output,
  ownerIdleSeconds = 1,
  ownerWaitMs = 15_000,
  lingerMs = 2000,
  backgroundLingerMs = 10_000,
  returnFocus = true,
  nativeInput,
  axAccess,
  captureScreen,
  liveCapture,
  downloadsDirectory = () => join(homedir(), 'Downloads'),
  hasAccessibility = () => true,
  overlay,
  reviewPanel,
  createImage,
  copyImageToClipboard,
  skyControls,
  parkSky,
  restoreSky,
  slowPointer = () => false,
  overlayRects = () => [],
}) {
  const liveTargets = new Map();
  const frameCache = createFrameCache({ ttlMs: 180 });
  let cachedDisplays;
  let cachedOpenApps;
  let lastLiveThumb = null;
  const clearDisplayCache = () => {
    cachedDisplays = undefined;
  };
  const readOpenApps = async (keptOut = [], fresh = false) => {
    if (!fresh && cachedOpenApps && Date.now() - cachedOpenApps.at < 2000)
      return cachedOpenApps.apps.filter(
        (item) => !isBlockedLocalBundle(item.bundle, keptOut, { allowEditor: true }),
      );
    const data = await run(['list-apps']).catch(() => ({ apps: [] }));
    const raw = Array.isArray(data?.apps) ? data.apps : [];
    const seenBundles = new Set();
    const apps = [];
    for (const item of raw) {
      const bundle =
        item.bundle_id ??
        (platform === 'darwin' ? await bundleIdForPid(item.pid).catch(() => '') : '') ??
        '';
      const name = String(item.name ?? '').trim();
      const key = String(bundle || name).toLowerCase();
      if (!name || !key || seenBundles.has(key)) continue;
      seenBundles.add(key);
      apps.push({ name, bundle: String(bundle || ''), pid: item.pid });
    }
    cachedOpenApps = { at: Date.now(), apps };
    return apps.filter(
      (item) => !isBlockedLocalBundle(item.bundle, keptOut, { allowEditor: true }),
    );
  };
  async function readDisplays() {
    if (cachedDisplays && Date.now() - cachedDisplays.at < 5_000) return cachedDisplays.list;
    const raw = await run(['list-displays']);
    const list = Array.isArray(raw) ? raw : [];
    cachedDisplays = { at: Date.now(), list };
    return list;
  }
  const pointBoundsMatch = (a, b, tolerance = 2) =>
    Boolean(
      a &&
      b &&
      Math.abs(a.x - b.x) <= tolerance &&
      Math.abs(a.y - b.y) <= tolerance &&
      Math.abs(a.width - b.width) <= tolerance &&
      Math.abs(a.height - b.height) <= tolerance,
    );
  let queue = Promise.resolve();
  let generation = 0;
  const children = new Set();
  const steps = new AsyncLocalStorage();
  const active = new Map();
  const stopped = () => new Error('STOPPED: Nod stopped, so this step did not run.');
  function alive(started, current) {
    if (
      started !== generation ||
      (current && current.generation !== generation) ||
      current?.cancelled ||
      (current?.deadline !== undefined && Date.now() > current.deadline)
    )
      throw stopped();
  }
  function run(args, input, command = spawnCommand) {
    const started = generation;
    const current = steps.getStore();
    const next = queue.then(() => {
      alive(started, current);
      return command(args, input, current);
    });
    queue = next.catch(() => {});
    return next;
  }

  function launchEntry(args, input, current) {
    return new Promise((resolve, reject) => {
      const launcher = platform === 'darwin' ? '/usr/bin/open' : '/usr/bin/gio';
      const child = execFile(launcher, args, { timeout: 10_000 }, (error) => {
        children.delete(child);
        current?.children.delete(child);
        if (error && platform === 'darwin')
          reject(
            new Error('ACTION_FAILED: macOS could not open the browser (' + error.code + ').'),
          );
        else if (error)
          reject(
            new Error(
              `ACTION_NOT_SUPPORTED: ${launcher} could not start the app: ${error.message}`,
            ),
          );
        else resolve({});
      });
      children.add(child);
      current?.children.add(child);
    });
  }

  function spawnCommand(args, input, current, timeout = answerMs) {
    return new Promise((resolve, reject) => {
      const child = execFile(
        binary,
        args,
        {
          timeout,
          maxBuffer: 32 * 1024 * 1024,
          env: {
            ...Object.fromEntries(
              passedEnvironment.flatMap((name) =>
                process.env[name] === undefined ? [] : [[name, process.env[name]]],
              ),
            ),
            AGENT_DESKTOP_HOME: home,
            ...(helper ? { AGENT_DESKTOP_MACOS_HELPER_PATH: helper } : {}),
          },
        },
        (error, stdout) => {
          children.delete(child);
          current?.children.delete(child);
          let envelope;
          try {
            envelope = JSON.parse(stdout);
          } catch {
            return reject(
              new Error(
                error
                  ? `agent-desktop failed: ${error.killed ? `it did not answer within ${Math.round(timeout / 1000)} seconds` : error.message}`
                  : 'agent-desktop returned no result.',
              ),
            );
          }
          if (envelope.ok) return resolve(envelope.data ?? {});
          const failure = envelope.error ?? {};
          const details = failure.details;
          reject(
            Object.assign(
              new Error(
                `${failure.code ?? 'ERROR'}: ${failure.message ?? 'agent-desktop failed.'}`,
              ),
              {
                code: failure.code,
                kind: details?.kind,
                lastCode: typeof details?.last_code === 'string' ? details.last_code : undefined,
                lastKind: typeof details?.last_kind === 'string' ? details.last_kind : undefined,
                attempts: typeof details?.attempts === 'number' ? details.attempts : undefined,
                skippedCount: Array.isArray(details?.skipped) ? details.skipped.length : undefined,
                delivery: failure.disposition?.delivery,
              },
            ),
          );
        },
      );
      children.add(child);
      current?.children.add(child);
      child.stdin?.end(input ?? '');
    });
  }

  const check = (value, pattern, what) => {
    if (typeof value !== 'string' || !pattern.test(value))
      throw new Error(`INVALID: Invalid ${what}.`);
    return value;
  };
  const appArg = (request) =>
    check(platform === 'darwin' && request.bundle ? request.bundle : request.app, appName, 'app');
  const scope = (request) => [
    '--app',
    appArg(request),
    ...(request.window ? ['--window-id', check(request.window, windowId, 'window')] : []),
  ];
  const inspectArgs = (request) => [
    'snapshot',
    ...scope(request),
    ...(request.menu ? ['--surface', 'menubar'] : []),
    '--max-depth',
    '50',
    ...deadline,
  ];

  function guarded(request, args, input) {
    if (!request.expected && !request.control && !request.noSecureFocus) return run(args, input);
    const started = generation;
    return run(args, input, async (args, input, current) => {
      const read = (args) => {
        alive(started, current);
        return spawnCommand(args, undefined, current);
      };
      if (request.noSecureFocus && !request.expected) {
        const data = await read([
          'find',
          ...scope(request),
          '--state',
          'focused',
          '--limit',
          '0',
          ...deadline,
        ]);
        if (
          !Array.isArray(data.matches) ||
          data.truncated ||
          data.matches.some(
            (node) =>
              secure(node) ||
              node.path?.some(
                (step) => typeof step !== 'string' || secure({ role: step.split(':')[0] }),
              ),
          )
        )
          throw new Error('POLICY_DENIED: A password field has focus, so this step did not run.');
      }
      if (request.expected) {
        const data = await read(inspectArgs(request));
        const inspected = inspectResult(
          data,
          platform === 'darwin' && Boolean(request.menu),
          request.control,
        );
        if (inspected.state !== request.expected)
          throw new Error('STALE_REF: That window changed since this step was checked.');
        if (request.expectedFocus && inspected.focus !== request.expectedFocus)
          throw new Error('STALE_REF: The keyboard target changed since this step was checked.');
        if (request.noSecureFocus && secureFocus(data.tree))
          throw new Error('POLICY_DENIED: A password field has focus, so this step did not run.');
      }
      for (const [id, control] of [
        [request.ref, request.control],
        [request.to, request.drop],
      ]) {
        if (!control) continue;
        const data = await read([
          'snapshot',
          '--root',
          check(id, ref, 'ref'),
          '--max-depth',
          '50',
          ...deadline,
        ]);
        inspectResult(data);
        const node = data.tree;
        if (secure(node)) throw new Error('POLICY_DENIED: Nod never uses password fields.');
        if (node.role !== control.role || (node.name ?? '') !== control.name)
          throw new Error('STALE_REF: That control changed since this step was checked.');
      }
      alive(started, current);
      return spawnCommand(args, input, current);
    });
  }

  const permissionCacheTtlMs = 5_000;
  let cachedPermissions;

  async function permissions() {
    const data = await run(['status']);
    surfaces = data.supported_surfaces ?? [];
    const state = {
      accessibility: data.permissions?.accessibility?.state ?? 'unknown',
      screen: data.permissions?.screen_recording?.state ?? 'unknown',
    };
    cachedPermissions = { state, until: Date.now() + permissionCacheTtlMs };
    return {
      platform,
      ...state,
      surfaces,
      sandboxed,
    };
  }
  let surfaces;

  async function permissionStates() {
    if (platform !== 'darwin') return null;
    const current = steps.getStore();
    if (current && 'permissions' in current) return current.permissions;
    if (cachedPermissions && Date.now() < cachedPermissions.until) {
      if (current) current.permissions = cachedPermissions.state;
      return cachedPermissions.state;
    }
    let state = null;
    try {
      const data = await run(['status'], undefined, (args, input, current) =>
        spawnCommand(args, input, current, 5_000),
      );
      surfaces = data.supported_surfaces ?? surfaces;
      state = {
        accessibility: data.permissions?.accessibility?.state ?? 'unknown',
        screen: data.permissions?.screen_recording?.state ?? 'unknown',
      };
      cachedPermissions = { state, until: Date.now() + permissionCacheTtlMs };
    } catch {
      state = null;
    }
    if (current) current.permissions = state;
    return state;
  }

  const isInventoryTimeout = (error) =>
    error instanceof Error &&
    (error.kind === 'global_window_inventory_unstable' ||
      (error.code === 'TIMEOUT' && /window inventory/i.test(error.message)));

  async function enrichInventoryTimeout(error) {
    if (!isInventoryTimeout(error)) return error;
    const state = await permissionStates();
    const notes = [];
    if (state)
      notes.push(
        `permissions: accessibility=${state.accessibility}, screen_recording=${state.screen}`,
      );
    const details = [
      error.lastCode ? `last_code=${error.lastCode}` : '',
      error.lastKind ? `last_kind=${error.lastKind}` : '',
      error.attempts !== undefined ? `attempts=${error.attempts}` : '',
      error.skippedCount !== undefined ? `skipped=${error.skippedCount}` : '',
    ].filter(Boolean);
    if (details.length) notes.push(`details: ${details.join(', ')}`);
    if (!notes.length) return error;
    return Object.assign(new Error(`${error.message} (${notes.join('; ')})`), {
      code: error.code,
      kind: error.kind,
      lastCode: error.lastCode,
      lastKind: error.lastKind,
      attempts: error.attempts,
      skippedCount: error.skippedCount,
      delivery: error.delivery,
    });
  }

  async function screenshot(request) {
    if (request.screen !== undefined) {
      const displayIndex = Number(request.screen);
      if (!Number.isInteger(displayIndex) || displayIndex < 0 || displayIndex > 16)
        throw new Error('INVALID: Display index must be a non-negative integer.');
      const displays = await run(['list-displays']);
      const list = Array.isArray(displays) ? displays : [];
      const chosen = list[displayIndex];
      if (!chosen?.bounds) throw new Error(`INVALID: Display ${displayIndex} is not connected.`);
      const meta = axAccess ? await axAccess.run('focusedMeta') : null;
      if (meta?.secure)
        throw new Error('POLICY_DENIED: A password field has focus, so Nod captured nothing.');
      const rawWindows = await run(['list-windows']);
      const visibleWindows = [];
      for (const [zOrder, item] of (Array.isArray(rawWindows) ? rawWindows : []).entries()) {
        if (item.visible === false || item.accessible === false || !item.bounds) continue;
        const bundle =
          item.bundle_id ?? (platform === 'darwin' ? await bundleIdForPid(item.pid) : '');
        visibleWindows.push({
          id: item.id,
          pid: item.pid,
          bundle,
          app: item.app_name ?? '',
          title: item.title ?? '',
          bounds: item.bounds,
          focused: Boolean(item.is_focused),
          zOrder,
        });
      }
      const frontmost = visibleWindows.find((item) => item.focused) ?? null;
      let captured = null;
      if (captureScreen) captured = await captureScreen(displayIndex, chosen);
      if (!captured?.image) {
        await mkdir(join(home, 'tmp'), { recursive: true, mode: 0o700 });
        const path = join(home, 'tmp', `screen-${process.pid}-${Date.now()}.png`);
        try {
          await run(['screenshot', '--screen', String(displayIndex), path]);
          const buffer = await readFile(path);
          const dims = pngSize(buffer) ?? {
            width: Math.round(chosen.bounds.width * (chosen.scale ?? 1)),
            height: Math.round(chosen.bounds.height * (chosen.scale ?? 1)),
          };
          captured = {
            image: buffer.toString('base64'),
            mimeType: 'image/png',
            width: dims.width,
            height: dims.height,
          };
        } finally {
          await rm(path, { force: true });
        }
      }
      const record = buildFrameRecord({
        kind: 'screen',
        image: captured.image,
        mimeType: captured.mimeType ?? 'image/png',
        width: captured.width,
        height: captured.height,
        displayIndex,
        displayId: chosen.id ?? String(displayIndex),
        displayBounds: chosen.bounds,
        scale: chosen.scale ?? 1,
        frontmost,
        windows: visibleWindows,
        priorHash: request.priorHash,
      });
      frameCache.put(record);
      return {
        image: record.unchanged ? undefined : record.image,
        unchanged: record.unchanged,
        mimeType: record.mimeType,
        frameId: record.frameId,
        kind: record.kind,
        displayIndex: record.displayIndex,
        displayId: record.displayId,
        displayBounds: record.displayBounds,
        scale: record.scale,
        width: record.width,
        height: record.height,
        hash: record.hash,
        capturedAt: record.capturedAt,
        frontmost: record.frontmost,
        windows: record.windows,
      };
    }
    await mkdir(join(home, 'tmp'), { recursive: true, mode: 0o700 });
    const path = join(home, 'tmp', `window-${process.pid}-${Date.now()}.png`);
    try {
      await guarded(request, ['screenshot', ...scope(request), path]);
      const buffer = await readFile(path);
      const dims = pngSize(buffer);
      const windowInfo = request.window
        ? await windowOf(request).catch(() => undefined)
        : undefined;
      const displays = windowInfo?.bounds ? await run(['list-displays']).catch(() => []) : [];
      const displayList = Array.isArray(displays) ? displays : [];
      const displayIndex = displayList.findIndex((item) =>
        pointInBounds(
          {
            x: windowInfo.bounds.x + windowInfo.bounds.width / 2,
            y: windowInfo.bounds.y + windowInfo.bounds.height / 2,
          },
          item.bounds,
        ),
      );
      const display = displayList[displayIndex >= 0 ? displayIndex : 0];
      if (!windowInfo?.bounds || !dims) return { image: buffer.toString('base64') };
      const record = buildFrameRecord({
        kind: 'window',
        image: buffer.toString('base64'),
        mimeType: 'image/png',
        width: dims.width,
        height: dims.height,
        displayIndex: displayIndex >= 0 ? displayIndex : 0,
        displayId: display?.id ?? '0',
        displayBounds: display?.bounds ?? windowInfo.bounds,
        scale: display?.scale ?? 1,
        pid: windowInfo.pid,
        bundle: request.bundle,
        app: request.app,
        windowId: request.window,
        windowTitle: windowInfo.title ?? '',
        windowBounds: windowInfo.bounds,
        priorHash: request.priorHash,
      });
      frameCache.put(record);
      return {
        image: record.unchanged ? undefined : record.image,
        unchanged: record.unchanged,
        mimeType: record.mimeType,
        frameId: record.frameId,
        kind: record.kind,
        displayIndex: record.displayIndex,
        displayId: record.displayId,
        displayBounds: record.displayBounds,
        scale: record.scale,
        width: record.width,
        height: record.height,
        hash: record.hash,
        capturedAt: record.capturedAt,
        pid: record.pid,
        bundle: record.bundle,
        app: record.app,
        windowId: record.windowId,
        windowTitle: record.windowTitle,
        windowBounds: record.windowBounds,
      };
    } finally {
      await rm(path, { force: true });
    }
  }

  async function verifyPointDelivery(request, point, expected, frameCheck) {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y))
      throw new Error('INVALID: Point coordinates must be finite numbers.');
    for (const rect of overlayRects()) {
      if (pointInBounds(point, rect))
        throw new Error('POLICY_DENIED: Refused input targeting Nodsky overlay or panel.');
    }
    if (request.expectedDisplay) {
      const list = await readDisplays();
      const match = list.find((item) => String(item.id) === String(request.expectedDisplay.id));
      if (
        !match ||
        !pointBoundsMatch(match.bounds, request.expectedDisplay.bounds, 1) ||
        Math.abs((match.scale ?? 1) - (request.expectedDisplay.scale ?? 1)) > 0.01
      )
        throw new Error('STALE_REF: The display layout or scale changed. Take a new screenshot.');
    }
    const rawWindows = await run(['list-windows']);
    const windows = (Array.isArray(rawWindows) ? rawWindows : []).filter(
      (item) => item.visible !== false && item.accessible !== false && item.bounds,
    );
    const hit = windows.find((item) => pointInBounds(point, item.bounds));
    if (!hit)
      throw new Error('AMBIGUOUS_TARGET: No accessible window is visible at those coordinates.');
    if (presence?.ownPid && hit.pid === presence.ownPid)
      throw new Error('POLICY_DENIED: Refused input targeting Nod itself.');
    if (expected) {
      const expectedId = expected.windowId ?? expected.id;
      if (expectedId && hit.id !== expectedId)
        throw new Error('STALE_REF: Another window now covers those coordinates.');
      if (expected.pid !== undefined && hit.pid !== expected.pid)
        throw new Error('STALE_REF: The app at those coordinates changed.');
      if (expected.bounds && !pointBoundsMatch(hit.bounds, expected.bounds, 2))
        throw new Error('STALE_REF: That window moved or resized. Take a new screenshot.');
    }
    if (axAccess) {
      const axHit = await axAccess.run('hitTest', point);
      if (axHit?.secure)
        throw new Error('POLICY_DENIED: Refused input targeting a password field.');
      if (axHit && expected?.pid !== undefined && axHit.pid && axHit.pid !== expected.pid)
        throw new Error('STALE_REF: Another app sits above those coordinates.');
      const meta = await axAccess.run('focusedMeta');
      if (meta?.secure)
        throw new Error('POLICY_DENIED: A password field has focus, so this step did not run.');
    } else if (request.noSecureFocus) {
      const data = await run([
        'find',
        '--app',
        hit.app_name ?? appArg(request),
        '--window-id',
        hit.id,
        '--state',
        'focused',
        '--limit',
        '0',
        ...deadline,
      ]).catch(() => ({ matches: [] }));
      if (
        !Array.isArray(data.matches) ||
        data.truncated ||
        data.matches.some(
          (node) =>
            secure(node) ||
            node.path?.some(
              (part) => typeof part !== 'string' || secure({ role: part.split(':')[0] }),
            ),
        )
      )
        throw new Error('POLICY_DENIED: A password field has focus, so this step did not run.');
    }
    if (frameCheck && createImage && request.expectedFrame && captureScreen) {
      const live = await captureScreen(request.displayIndex ?? 0);
      if (live?.image && !patchMatches(createImage, request.expectedFrame, live.image, frameCheck))
        throw new Error('STALE_REF: The pixels at that target changed. Take a new screenshot.');
    }
    return hit;
  }

  async function ensurePointFocus(hit, request) {
    if (hit.is_focused) return;
    const bundle = (platform === 'darwin' ? await bundleIdForPid(hit.pid) : '') || hit.app_name;
    const target = { app: hit.app_name, bundle, window: hit.id };
    await focused(target, hit, async () => {});
  }

  const chromiumApps = new Map();
  const bundleIds = new Map();
  const stale = new Set();
  let session;

  async function appProcess(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return undefined;
    const path = (await commandOutput('/bin/ps', ['-o', 'comm=', '-p', String(pid)])).trim();
    const match = path.match(/^(.*?\.app)\/Contents\/MacOS\/(.+)$/);
    return match ? { path, bundle: match[1], executable: match[2] } : undefined;
  }

  async function bundleIdForPid(pid) {
    if (platform !== 'darwin') return '';
    const info = await appProcess(pid);
    if (!info) return '';
    const key = `${pid}:${info.path}`;
    if (!bundleIds.has(key)) {
      const plist = join(info.bundle, 'Contents', 'Info.plist');
      bundleIds.set(
        key,
        Promise.all([
          commandOutput('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleExecutable', plist]),
          commandOutput('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIdentifier', plist]),
        ]).then(([executable, id]) => (executable.trim() === info.executable ? id.trim() : '')),
      );
    }
    return bundleIds.get(key);
  }

  function chromium(pid) {
    if (platform !== 'darwin') return false;
    if (!chromiumApps.has(pid))
      chromiumApps.set(
        pid,
        appProcess(pid).then(async (info) => {
          if (!info) return false;
          const frameworks = await readdir(join(info.bundle, 'Contents', 'Frameworks')).catch(
            () => [],
          );
          return frameworks.some((name) => chromiumFrameworks.test(name));
        }),
      );
    return chromiumApps.get(pid);
  }

  async function frontmost() {
    return (await run(['list-windows']).catch(() => [])).find((item) => item.is_focused);
  }

  async function windowOf(target) {
    if (!target.window) return undefined;
    const windows = await run(['list-windows', '--app', appArg(target)]);
    return windows.find((window) => window.id === target.window);
  }

  let followed;
  let following;
  let polling = false;
  function frame(target, bounds, waiting = false) {
    const changed = followed?.waiting !== waiting || followed?.target.window !== target.window;
    followed = { target, bounds: followed && !changed ? followed.bounds : bounds, waiting };
    if (changed) presence.show({ app: target.app, bounds: followed.bounds, waiting });
    following ??= steps.exit(() => setInterval(follow, 300).unref());
  }

  async function follow() {
    const current = followed;
    if (!current || polling) return;
    polling = true;
    try {
      const windows = await run([
        'list-windows',
        ...scope({ app: current.target.app, bundle: current.target.bundle }),
      ]).catch(() => []);
      const bounds = windows.find((item) => item.id === current.target.window)?.bounds;
      if (
        !bounds ||
        followed !== current ||
        JSON.stringify(bounds) === JSON.stringify(current.bounds)
      )
        return;
      current.bounds = bounds;
      presence.show({ app: current.target.app, bounds, waiting: current.waiting });
    } finally {
      polling = false;
    }
  }

  function unframe() {
    followed = undefined;
    clearInterval(following);
    following = undefined;
    presence.hide();
  }

  async function waitForOwner(target, bounds) {
    const until = Date.now() + ownerWaitMs;
    const started = generation;
    const current = steps.getStore();
    const awake = () => {
      try {
        alive(started, current);
      } catch (error) {
        unframe();
        throw error;
      }
    };
    while (presence.idleSeconds() < ownerIdleSeconds) {
      awake();
      if (Date.now() > until) {
        unframe();
        throw new Error(
          `OWNER_ACTIVE: The owner kept using the computer, so Nod didn't bring ${target.app} to the front and sent nothing. Try again when they pause.`,
        );
      }
      frame(target, bounds, true);
      await delay(250);
    }
    awake();
  }

  function giveBack(previous, pid, window) {
    if (!returnFocus) return Promise.resolve();
    return steps.exit(async () => {
      if (!previous) return;
      const front = await frontmost();
      if (front?.pid !== pid || (window && front.id !== window)) return;
      if (previous.pid === presence.ownPid) return presence.focusSelf();
      if (previous.window)
        await run(['focus-window', '--app', previous.app, '--window-id', previous.window]).catch(
          () => {},
        );
    });
  }

  async function release(handover = false) {
    const ending = session;
    session = undefined;
    if (!ending) return;
    clearTimeout(ending.timer);
    unframe();
    if (handover) return ending;
    await giveBack(ending.previous, ending.pid, ending.window);
  }

  async function focused(target, window, work) {
    if (session?.window !== target.window) {
      const handed = await release(true);
      let previous = handed?.previous;
      try {
        if (ownerIdleSeconds > 0) await waitForOwner(target, window.bounds);
        if (returnFocus && !handed) {
          const back = await frontmost();
          previous =
            back && back.id !== target.window
              ? { pid: back.pid, app: back.app_name, window: back.id }
              : undefined;
        }
        frame(target, window.bounds);
        if (returnFocus || !window.is_focused) await run(['focus-window', ...scope(target)]);
      } catch (error) {
        unframe();
        if (handed) await giveBack(handed.previous, handed.pid, handed.window);
        else await giveBack(previous, window.pid, target.window);
        throw error;
      }
      session = { window: target.window, pid: window.pid, previous };
    } else {
      clearTimeout(session.timer);
      try {
        if (ownerIdleSeconds > 0) await waitForOwner(target, window.bounds);
      } catch (error) {
        await release();
        throw error;
      }
      frame(target, window.bounds);
    }
    try {
      return await work();
    } finally {
      if (session) session.timer = setTimeout(() => void release(), lingerMs);
    }
  }

  let backgroundTimer;
  async function shown(request, work) {
    clearTimeout(backgroundTimer);
    if (!followed) presence.show({ app: request.app ?? request.bundle, background: true });
    try {
      return await work();
    } finally {
      backgroundTimer = setTimeout(() => {
        if (!followed) presence.hide();
      }, backgroundLingerMs);
    }
  }

  const activeReviews = new Set();
  async function cancel(step) {
    if (step !== undefined) {
      const current = active.get(step);
      if (!current) return;
      current.cancelled = true;
      for (const child of current.children) child.kill();
      return;
    }
    generation++;
    for (const controller of activeReviews) controller.abort();
    activeReviews.clear();
    for (const child of children) child.kill();
    clearTimeout(backgroundTimer);
    if (session) await release();
    else unframe();
  }

  async function act(
    request,
    args,
    { input, found = windowOf(request), front = false, ready } = {},
  ) {
    const target = { app: request.app, bundle: request.bundle, window: request.window };
    const window = await found;
    if (front && !window && ['hover', 'drag', 'double-click'].includes(args[0]))
      throw new Error('STALE_REF: The pointer target window is gone.');
    const inFront = window && (front || (await chromium(window.pid)));
    if (!inFront)
      try {
        return await guarded(request, args, input);
      } catch (error) {
        if (!window || !needsFocus(error)) throw error;
      }
    if (inFront) stale.add(target.window);
    return focused(target, window, async () => {
      const headed = async () =>
        guarded(ready ? await ready() : request, [...args, '--headed'], input);
      if (inFront || args[0] === 'press')
        try {
          return await guarded(request, [...args, '--headed'], input);
        } catch (error) {
          if (
            args[0] === 'click' &&
            error.delivery === 'not_delivered' &&
            /occluded by (?:scrollarea|group|webarea|document)/i.test(error.message)
          )
            return guarded(request, args, input);
          if (!ready || error.delivery !== 'not_delivered' || !/focus/i.test(error.message))
            throw error;
          return headed();
        }
      try {
        return await guarded(request, args, input);
      } catch (error) {
        if (!needsFocus(error)) throw error;
        return headed();
      }
    });
  }

  const focusArgs = (at) => ['focus', at, ...(platform === 'darwin' ? [] : ['--headed'])];

  async function hasFocus(at) {
    const { tree } = await run(['snapshot', '--root', at, '--max-depth', '0', ...deadline]);
    return Boolean(tree && isFocused(tree));
  }

  async function keyboardFocus(request) {
    const at = check(request.ref, ref, 'ref');
    if (await hasFocus(at)) return { ...request, noSecureFocus: true };
    if (request.keepFocus)
      throw new Error(
        'STALE_REF: That field lost keyboard focus since this step was checked, so Nod typed nothing.',
      );
    const focus = await guarded(request, focusArgs(at)).catch((error) => {
      if (
        error.delivery !== 'not_delivered' ||
        !/^ACTION_(FAILED|NOT_SUPPORTED):/.test(error.message)
      )
        throw error;
    });
    const placed = { ...request, expected: undefined };
    const input = { ...placed, noSecureFocus: true };
    if (focus?.disposition?.delivery === 'delivered_verified' || (await hasFocus(at))) return input;
    await guarded(placed, ['click', at, '--headed']);
    for (let attempt = 0; attempt < 3; attempt++) {
      if (await hasFocus(at)) return input;
      await delay(150);
    }
    throw new Error(
      'ACTION_NOT_SUPPORTED: That field did not take keyboard focus, so Nod typed nothing.',
    );
  }

  async function type(request) {
    const target = { app: request.app, bundle: request.bundle, window: request.window };
    const window = await windowOf(target);
    if (window && (pasteRoles.has(request.role) || (await chromium(window.pid))))
      return paste(request, target, window);
    if (pasteRoles.has(request.role))
      throw new Error('ACTION_NOT_SUPPORTED: Nod can type into this area only in its own window.');
    const field = request.role === 'textfield';
    if (platform === 'darwin' && window && field && request.settable === false)
      return paste(request, target, window, () => keyboardFocus(request));
    return act(request, ['type', check(request.ref, ref, 'ref'), '--stdin'], {
      input: String(request.text ?? ''),
      found: Promise.resolve(window),
      front: platform === 'win32',
      ready: field ? () => keyboardFocus(request) : undefined,
    });
  }

  async function paste(
    request,
    target,
    window,
    focus = async () => {
      await guarded(request, focusArgs(check(request.ref, ref, 'ref')));
      return request;
    },
  ) {
    stale.add(target.window);
    return focused(target, window, async () => {
      const placed = await focus();
      const saved = await presence.clipboard.save();
      try {
        await presence.clipboard.write(String(request.text ?? ''));
        return await guarded({ ...placed, noSecureFocus: true }, [
          'press',
          platform === 'darwin' ? 'cmd+v' : 'ctrl+v',
          ...scope(target),
          '--headed',
        ]);
      } finally {
        await delay(400);
        try {
          await presence.clipboard.restore(saved);
        } catch {
          await Promise.resolve(presence.clipboard.write('')).catch(() => {});
        }
      }
    });
  }

  async function observe(request, work) {
    const target = { app: request.app, bundle: request.bundle, window: request.window };
    if (!stale.has(target.window))
      try {
        return await work();
      } catch (error) {
        if (!target.window || !needsFocus(error)) throw error;
      }
    const window = await windowOf(target);
    if (!window) return await work();
    const result = await focused(target, window, work);
    stale.delete(target.window);
    return result;
  }

  const operations = {
    permissions,
    displays: async () => {
      const list = await readDisplays();
      return {
        displays: list.map((item, index) => ({
          index,
          id: String(item.id ?? index),
          primary: Boolean(item.is_primary),
          bounds: item.bounds,
          scale: item.scale ?? 1,
        })),
      };
    },
    review: async (request) => {
      if (!reviewPanel) return { unsupported: true };
      const allowed = await reviewPanel.approve({
        action: String(request.action ?? 'Action'),
        details: String(request.details ?? ''),
        step: request.step,
        frame: request.frame,
        signal: request.signal,
      });
      return { allowed: Boolean(allowed) };
    },
    hit_test: async (request) => {
      const point = { x: Number(request.x), y: Number(request.y) };
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y))
        throw new Error('INVALID: Supply numeric x and y coordinates.');
      const rawWindows = await run(['list-windows']);
      const hit = (Array.isArray(rawWindows) ? rawWindows : []).find(
        (item) =>
          item.visible !== false && item.accessible !== false && pointInBounds(point, item.bounds),
      );
      if (!hit) return { hit: null };
      const bundle = (platform === 'darwin' ? await bundleIdForPid(hit.pid) : '') || hit.app_name;
      const axHit = axAccess ? await axAccess.run('hitTest', point) : null;
      return {
        hit: {
          pid: hit.pid,
          bundle,
          app: hit.app_name ?? '',
          windowId: hit.id,
          title: hit.title ?? '',
          bounds: hit.bounds,
          focused: Boolean(hit.is_focused),
          secure: Boolean(axHit?.secure),
          documentUrl: axHit?.documentUrl ?? '',
        },
      };
    },
    focused_meta: async () => ({ meta: axAccess ? await axAccess.run('focusedMeta') : null }),
    check_field: async (request) => {
      if (typeof request?.expectedValue !== 'string' || request.expectedValue.length > 5000) {
        return { checked: false, reason: 'invalid_expected' };
      }
      if (!axAccess) return { checked: false, reason: 'unavailable' };
      const meta = await axAccess.run('focusedMeta').catch(() => null);
      if (!meta?.pid) return { checked: false, reason: 'no_focus' };
      if (meta.own || meta.pid === presence?.ownPid) return { checked: false, blocked: true };
      if (meta.secure) return { checked: false, secure: true };
      const keptOut = Array.isArray(request?.keptOut) ? request.keptOut : [];
      if (platform === 'darwin') {
        const bundle = await bundleIdForPid(meta.pid);
        if (!bundle || isBlockedLocalBundle(bundle, keptOut, { allowEditor: true })) {
          return { checked: false, blocked: true };
        }
      }
      const checked = await axAccess
        .run('checkField', { expectedValue: request.expectedValue })
        .catch(() => null);
      return checked ?? { checked: false, reason: 'unavailable' };
    },
    live_wallpaper: async (request) => {
      const mode = wallpaperMode(request.ownerWords);
      if (platform !== 'darwin' || !mode)
        throw new Error('Expected an explicit macOS wallpaper request.');
      if (
        request.keptOut?.some((id) =>
          ['com.apple.finder', 'com.apple.systempreferences'].includes(id.toLowerCase()),
        )
      )
        throw new Error('Finder or System Settings is excluded from computer use.');
      const current = steps.getStore();
      alive(generation, current);
      return latestWallpaper(downloadsDirectory(), mode === 'apply', (child, add) => {
        for (const set of [children, current.children])
          if (add) set.add(child);
          else set.delete(child);
      });
    },
    control_hints: async (request) => {
      liveTargets.clear();
      if (platform === 'darwin' && !hasAccessibility())
        return {
          hints: 'macOS Accessibility permission is missing for the desktop app.',
          count: 0,
          source: 'permission',
        };
      if (!axAccess || !request.bounds) return { hints: '', count: 0, source: 'unavailable' };
      let snapshot = await axAccess.run('snapshot');
      if (snapshot?.axActivated) {
        await delay(140);
        snapshot = await axAccess.run('snapshot');
        if (!controlMap(snapshot, request.bounds).length) {
          await delay(220);
          snapshot = await axAccess.run('snapshot');
        }
      }
      if (request.expectedPid && snapshot?.pid !== request.expectedPid)
        return {
          hints: 'Focus changed or controls unavailable. Observe again before acting.',
          count: 0,
          source: 'unavailable',
        };
      if (snapshot?.pid && platform === 'darwin') {
        const bundle = await bundleIdForPid(snapshot.pid);
        if (!bundle || isBlockedLocalBundle(bundle, request.keptOut ?? [], { allowEditor: true }))
          return {
            hints: 'Accessibility data withheld for this app.',
            count: 0,
            source: 'unavailable',
          };
      }
      const items = controlMap(snapshot, request.bounds);
      if (!items.length) {
        return {
          hints:
            'A11y: unavailable/empty (canvas app such as Excalidraw or lazy browser tree) — verify visually using the screenshot and normalized [0..1000] coordinates.',
          count: 0,
          source: snapshot ? 'empty' : 'error',
        };
      }
      const sortedControls = rankedControls(items);
      for (const item of sortedControls) liveTargets.set(item.target.control.id, item);
      return {
        hints: controlHints(items),
        count: sortedControls.length,
        source: 'tree',
        controls: sortedControls.map(({ role, name, x, y, w, h, target: { control } }) => ({
          binding: control.id,
          role,
          name,
          x,
          y,
          w: Math.round(w * 10) / 10,
          h: Math.round(h * 10) / 10,
          ...(control.focused ? { focused: true } : {}),
          ...(control.selected ? { selected: true } : {}),
        })),
      };
    },
    live_capture: async (request) => {
      if (!liveCapture)
        throw new Error('ACTION_NOT_SUPPORTED: Live capture requires the desktop app.');
      const keptOut = Array.isArray(request?.keptOut) ? request.keptOut : [];
      let [captured, meta, openApps] = await Promise.all([
        liveCapture(request.region),
        axAccess ? axAccess.run('focusedMeta').catch(() => null) : Promise.resolve(null),
        readOpenApps(keptOut, false).catch(() => []),
      ]);
      if (!meta && !request.idle && axAccess) {
        await delay(60);
        meta = await axAccess.run('focusedMeta').catch(() => null);
      }
      if (!captured?.image)
        throw new Error('ACTION_FAILED: Could not capture the screen for Gemini Live.');
      let frontmost = null;
      if (meta?.own || (meta?.pid && meta.pid === presence?.ownPid)) {
        frontmost = {
          pid: meta.pid,
          bundle: 'dev.nod.desktop',
          app: 'Nodsky',
          own: true,
        };
      } else if (meta?.pid) {
        const info = platform === 'darwin' ? await appProcess(meta.pid) : undefined;
        const bundle = platform === 'darwin' ? await bundleIdForPid(meta.pid) : '';
        const appNameLabel = info?.bundle ? basename(info.bundle, '.app') : '';
        frontmost = {
          pid: meta.pid,
          ...(bundle ? { bundle } : {}),
          ...(appNameLabel ? { app: appNameLabel } : {}),
          ...(meta.windowTitle ? { windowTitle: meta.windowTitle } : {}),
          ...(meta.focusedRole ? { focusedRole: meta.focusedRole } : {}),
          ...(meta.focusedLabel ? { focusedLabel: meta.focusedLabel } : {}),
        };
      }
      let changedRect;
      if (!request.region && !request.idle && createImage) {
        try {
          const img = createImage(toDataUrl(captured.image, 'image/jpeg'));
          if (typeof img?.resize === 'function' && typeof img?.toBitmap === 'function') {
            const imgSize =
              typeof img.getSize === 'function' ? img.getSize() : { width: 160, height: 90 };
            const cols = 160;
            const rows = Math.max(
              1,
              Math.round((Math.max(1, imgSize.height) * cols) / Math.max(1, imgSize.width)),
            );
            const thumb = img.resize({ width: cols, height: rows }).toBitmap();
            if (lastLiveThumb && lastLiveThumb.length === thumb.length) {
              changedRect = computeChangedRect(lastLiveThumb, thumb, cols, rows, 24);
            }
            lastLiveThumb = thumb;
          }
        } catch {}
      }
      return {
        ...captured,
        ...(changedRect !== undefined ? { changedRect } : {}),
        frontmost,
        openApps: openApps.slice(0, 25).map(({ name, bundle }) => ({ name, bundle })),
      };
    },
    live_preview: async (request) => {
      if (!overlay) return { ok: false };
      if (request?.clear) {
        overlay.clear?.();
        return { ok: true };
      }
      const step = request?.liveStep;
      if (!step || !Number.isFinite(Number(step.x)) || !Number.isFinite(Number(step.y))) {
        return { ok: false };
      }
      const bounds =
        request.displayBounds && request.displayBounds.width > 0 && request.displayBounds.height > 0
          ? request.displayBounds
          : undefined;
      await overlay
        .highlightTarget?.(
          {
            x: Number(step.x),
            y: Number(step.y),
            w: Number(step.w ?? 0),
            h: Number(step.h ?? 0),
            text: String(step.action ?? '').replaceAll('_', ' '),
          },
          bounds,
          { lifetimeMs: 3000 },
        )
        .catch(() => {});
      return { ok: true };
    },
    resolve_review: async (request) => ({
      resolved: Boolean(reviewPanel?.respond?.(Boolean(request?.allow))),
    }),
    live_step: async (request) => {
      const step = request.liveStep;
      if (!step || typeof step !== 'object') throw new Error('INVALID: Missing live step.');
      const keptOut = Array.isArray(request.keptOut) ? request.keptOut : [];
      const current = steps.getStore();
      const started = current?.generation ?? generation;
      alive(started, current);
      const boundPoint = async (binding, x, y, bounds) => {
        if (!binding) return normalizedToScreenPoint(bounds, x, y);
        const item = liveTargets.get(binding);
        if (
          !item ||
          item.x !== x ||
          item.y !== y ||
          !axAccess ||
          !(await axAccess.run('matches', item.target))
        )
          throw new Error('STALE_REF: The observed control moved or changed. Observe again.');
        alive(started, current);
        const c = item.target.control;
        return { x: Math.round(c.x + c.width / 2), y: Math.round(c.y + c.height / 2) };
      };
      const approveLive = async (action, details, stepInfo, frame, displayBounds) => {
        if (!reviewPanel)
          throw new Error('POLICY_DENIED: Review panel unavailable for destructive action.');
        const controller = new AbortController();
        activeReviews.add(controller);
        try {
          const allowed = await reviewPanel.approve({
            action,
            details,
            step: stepInfo,
            frame,
            displayBounds,
            signal: controller.signal,
          });
          if (!allowed) throw new Error('POLICY_DENIED: Cancelled by owner.');
        } finally {
          activeReviews.delete(controller);
        }
      };
      const waitForBundleFocus = async (bundle) => {
        if (!axAccess) {
          await delay(120);
          return;
        }
        const until = Date.now() + 850;
        while (Date.now() < until) {
          alive(started, current);
          const focusedMeta = await axAccess.run('focusedMeta').catch(() => null);
          const focusedBundle = focusedMeta?.pid ? await bundleIdForPid(focusedMeta.pid) : '';
          if (focusedBundle.toLowerCase() === bundle.toLowerCase()) break;
          await delay(40);
        }
      };
      const resolveRunningApp = async (query) => {
        const wanted = String(query ?? '')
          .trim()
          .toLowerCase();
        if (!wanted) return null;
        const apps = await readOpenApps(keptOut, true);
        return (
          apps.find(
            (item) => item.bundle.toLowerCase() === wanted || item.name.toLowerCase() === wanted,
          ) ??
          apps.find((item) => item.name.toLowerCase().includes(wanted)) ??
          null
        );
      };
      if (step.action === 'observe') {
        cachedOpenApps = undefined;
        return { note: 'Requested a fresh screen observation.' };
      }
      if (step.action === 'apps') {
        const apps = await readOpenApps(keptOut, true);
        return {
          note: apps.length
            ? `Open apps: ${apps.map((item) => `${item.name}${item.bundle ? ` (${item.bundle})` : ''}`).join(', ')}.`
            : 'No open apps found.',
        };
      }
      if (step.action === 'open') {
        if (platform !== 'darwin')
          throw new Error('ACTION_NOT_SUPPORTED: Direct live open currently supports macOS.');
        let bundle = String(step.bundle ?? '');
        let label = String(step.name ?? step.text ?? '');
        if (!bundle) {
          const match = await resolveRunningApp(step.text);
          if (!match?.bundle)
            throw new Error(
              `INVALID: "${step.text}" is not a built-in alias or currently open app. Call apps to see open apps.`,
            );
          bundle = match.bundle;
          label = match.name;
        }
        if (isBlockedLocalBundle(bundle, keptOut, { allowEditor: true }))
          throw new Error(`POLICY_DENIED: ${label} is blocked or kept out.`);
        if (axAccess) {
          const focused = await axAccess.run('focusedMeta').catch(() => null);
          const focusedBundle = focused?.pid ? await bundleIdForPid(focused.pid) : '';
          if (focusedBundle && focusedBundle.toLowerCase() === bundle.toLowerCase()) {
            return { note: `${label} is already focused.` };
          }
        }
        await new Promise((resolve, reject) =>
          execFile('/usr/bin/open', ['-b', bundle], { timeout: 5000 }, (error) =>
            error ? reject(error) : resolve(),
          ),
        );
        cachedOpenApps = undefined;
        await waitForBundleFocus(bundle);
        return { note: `Opened ${label}.` };
      }
      if (step.action === 'open_url') {
        if (platform !== 'darwin')
          throw new Error('ACTION_NOT_SUPPORTED: open_url currently supports macOS.');
        const bundle = String(step.bundle ?? 'com.google.Chrome');
        const url = new URL(String(step.text ?? ''));
        if (
          ![
            'com.google.Chrome',
            'com.apple.Safari',
            'org.mozilla.firefox',
            'com.microsoft.edgemac',
            'com.brave.Browser',
          ].includes(bundle) ||
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          url.port
        )
          throw new Error('POLICY_DENIED: Unsupported browser or address.');
        if (isBlockedLocalBundle(bundle, keptOut))
          throw new Error('POLICY_DENIED: That browser is kept out.');
        await new Promise((resolve, reject) =>
          execFile('/usr/bin/open', ['-b', bundle, url.href], { timeout: 5000 }, (error) =>
            error ? reject(error) : resolve(),
          ),
        );
        cachedOpenApps = undefined;
        await waitForBundleFocus(bundle);
        return {
          note: `Requested navigation to ${url.hostname} in ${bundle}. Verify the loaded page in the new screenshot.`,
        };
      }
      if (step.action === 'wait') {
        const ms = Math.max(50, Math.min(1000, Math.round(Number(step.ms ?? 300))));
        await delay(ms);
        alive(started, current);
        return { note: `Waited ${ms} ms.` };
      }
      const boundsFromRequest = request.displayBounds;
      const getBounds = async () => {
        if (boundsFromRequest && boundsFromRequest.width > 0 && boundsFromRequest.height > 0)
          return boundsFromRequest;
        const displays = await readDisplays();
        const chosen = displays.find((item) => item.is_primary) ?? displays[0];
        if (!chosen?.bounds) throw new Error('ACTION_FAILED: Could not read display bounds.');
        return chosen.bounds;
      };
      if (step.action === 'window') {
        const operation = String(step.operation ?? '');
        let targetApp = null;
        if (step.app || step.text) {
          targetApp = await resolveRunningApp(step.app || step.text);
          if (!targetApp?.bundle)
            throw new Error(
              `INVALID: Window target "${step.app || step.text}" is not currently open. Call apps to list open apps.`,
            );
        } else if (axAccess && platform === 'darwin') {
          const meta = await axAccess.run('focusedMeta').catch(() => null);
          if (meta?.pid) {
            const bundle = await bundleIdForPid(meta.pid);
            const info = await appProcess(meta.pid);
            targetApp = {
              pid: meta.pid,
              bundle,
              name: info?.bundle ? basename(info.bundle, '.app') : bundle,
            };
          }
        }
        if (!targetApp?.bundle) throw new Error('INVALID: No target window app found.');
        if (
          /^(dev\.nod\.desktop(\..+)?|com\.github\.electron|io\.n8n\.nod|nod)$/i.test(
            targetApp.bundle,
          )
        )
          throw new Error('POLICY_DENIED: Nodsky cannot move or alter its own window.');
        if (isBlockedLocalBundle(targetApp.bundle, keptOut))
          throw new Error(`POLICY_DENIED: ${targetApp.name} is blocked or kept out.`);
        const windows = await Promise.race([
          run(['list-windows', '--app', targetApp.bundle]).catch(() => []),
          delay(2_000).then(() => null),
        ]);
        if (windows === null) {
          throw new Error(
            `ACTION_FAILED: Listing windows for ${targetApp.name} timed out. Use open or click directly.`,
          );
        }
        const visible = (Array.isArray(windows) ? windows : []).filter(
          (item) => item.visible !== false && item.accessible !== false,
        );
        const chosen = visible.find((item) => item.is_focused) ?? visible[0];
        if (!chosen)
          throw new Error(`ACTION_FAILED: No accessible window found for ${targetApp.name}.`);
        const bounds = await getBounds();
        const result = await operations.window_action({
          app: targetApp.name,
          bundle: targetApp.bundle,
          window: chosen.id,
          operation,
          ...(operation === 'move'
            ? {
                x: bounds.x + Math.round((Number(step.x) * bounds.width) / 1000),
                y: bounds.y + Math.round((Number(step.y) * bounds.height) / 1000),
              }
            : {}),
          ...(operation === 'resize'
            ? {
                width: Math.max(100, Math.round((Number(step.w) * bounds.width) / 1000)),
                height: Math.max(100, Math.round((Number(step.h) * bounds.height) / 1000)),
              }
            : {}),
        });
        cachedOpenApps = undefined;
        await delay(120);
        return {
          note: `${targetApp.name} window ${operation} done.`,
          ...(result?.windowId ? { windowId: result.windowId } : {}),
        };
      }
      if (['label', 'box', 'line'].includes(step.action)) {
        if (!overlay)
          throw new Error('ACTION_NOT_SUPPORTED: Screen annotations require the desktop app.');
        const bounds = await getBounds();
        if (request.binding) await boundPoint(request.binding, step.x, step.y, bounds);
        await overlay.show(step, bounds);
        return { note: `Marked ${step.text || step.action}.` };
      }
      if (step.action === 'copy_region') {
        if (!copyImageToClipboard || !createImage || !liveCapture)
          throw new Error('ACTION_NOT_SUPPORTED: Region clipboard copy requires the desktop app.');
        const captured = await liveCapture();
        if (!captured?.image) throw new Error('ACTION_FAILED: Could not capture the screen.');
        await approveLive(
          'copy region',
          'Copy selected screen region to clipboard',
          step,
          toDataUrl(captured.image, 'image/jpeg'),
          captured.bounds ?? (await getBounds()),
        );
        const img = createImage(toDataUrl(captured.image, 'image/jpeg'));
        const { width, height } = img.getSize();
        const x = Math.floor((width * Number(step.x)) / 1000);
        const y = Math.floor((height * Number(step.y)) / 1000);
        const w = Math.max(1, Math.floor((width * Number(step.w)) / 1000));
        const h = Math.max(1, Math.floor((height * Number(step.h)) / 1000));
        const cropped = img.crop({ x, y, width: w, height: h });
        await copyImageToClipboard(cropped.toPNG());
        return { note: 'Copied region to clipboard.' };
      }
      if (!nativeInput)
        throw new Error('ACTION_NOT_SUPPORTED: Native input driver is unavailable.');
      if (platform === 'darwin' && !hasAccessibility())
        throw new Error('PERM_DENIED: Allow Accessibility in System Settings to control apps.');
      const meta = axAccess ? await axAccess.run('focusedMeta').catch(() => null) : null;
      if (meta?.secure)
        throw new Error('POLICY_DENIED: A password field has focus, so Nodsky sent nothing.');
      const checkFocusedBundle = async () => {
        if (meta?.own || (meta?.pid && meta.pid === presence?.ownPid))
          throw new Error(
            'POLICY_DENIED: Nodsky has focus. Call open for the target app or click inside its window first.',
          );
        if (platform !== 'darwin' || !meta?.pid) return;
        const bundle = await bundleIdForPid(meta.pid);
        if (/^(dev\.nod\.desktop(\..+)?|com\.github\.electron|io\.n8n\.nod|nod)$/i.test(bundle))
          throw new Error(
            'POLICY_DENIED: Nodsky has focus. Call open for the target app or click inside its window first.',
          );
        if (bundle && isBlockedLocalBundle(bundle, keptOut))
          throw new Error('POLICY_DENIED: That app is blocked or kept out.');
      };
      const checkPointTarget = async (point, requireReview, displayBounds) => {
        if (overlayRects().some((rect) => pointInBounds(point, rect))) {
          if (parkSky?.(point)) {
            await delay(35);
          } else {
            throw new Error(
              'STALE_REF: Nodsky covers this point. Observe the screen again and choose a visible target.',
            );
          }
        }
        const axHit = axAccess ? await axAccess.run('hitTest', point).catch(() => null) : null;
        if (axHit?.secure)
          throw new Error('POLICY_DENIED: Refused input targeting a password field.');
        if (platform === 'darwin' && axHit?.pid) {
          if (axHit.pid === presence?.ownPid)
            throw new Error(
              'STALE_REF: Nodsky covers this point. Observe again before continuing.',
            );
          const bundle = await bundleIdForPid(axHit.pid);
          if (bundle && isBlockedLocalBundle(bundle, keptOut))
            throw new Error('POLICY_DENIED: That app is blocked or kept out.');
        }
        if (requireReview && axHit?.label && isDangerousLocalLabel(axHit.label)) {
          const captured = liveCapture ? await liveCapture().catch(() => null) : null;
          await approveLive(
            step.action.replaceAll('_', ' '),
            axHit.label,
            step,
            captured?.image ? toDataUrl(captured.image, 'image/jpeg') : undefined,
            displayBounds,
          );
        }
      };
      frameCache.clear();
      if (['move', 'click', 'double_click', 'right_click'].includes(step.action)) {
        const bounds = await getBounds();
        const point = await boundPoint(request.binding, step.x, step.y, bounds);
        try {
          await checkPointTarget(point, step.action !== 'move', bounds);
          if (request.requireConfirm && step.action !== 'move') {
            const captured = liveCapture ? await liveCapture().catch(() => null) : null;
            const reasonTag = request.confirmReason
              ? ` (${String(request.confirmReason).slice(0, 80)})`
              : '';
            await approveLive(
              step.action.replaceAll('_', ' '),
              `Confirm ${step.action.replaceAll('_', ' ')} at (${point.x},${point.y})${reasonTag}`,
              step,
              captured?.image ? toDataUrl(captured.image, 'image/jpeg') : undefined,
              bounds,
            );
          }
          alive(started, current);
          await movePointerWithEasing(nativeInput, point, point, {
            slow: slowPointer(),
            check: () => alive(started, current),
          });
          if (step.action !== 'move') {
            await delay(15);
            alive(started, current);
            if (request.binding) await boundPoint(request.binding, step.x, step.y, bounds);
            const button = step.action === 'right_click' ? 'right' : 'left';
            const count = step.action === 'double_click' ? 2 : 1;
            nativeInput.click(point, button, count);
            await delay(55);
          }
          return {
            note: `${step.action.replaceAll('_', ' ')} (${point.x},${point.y} px).`,
          };
        } finally {
          restoreSky?.();
        }
      }
      if (step.action === 'drag') {
        const bounds = await getBounds();
        const from = await boundPoint(request.binding, step.x, step.y, bounds);
        const to = await boundPoint(request.destinationBinding, step.toX, step.toY, bounds);
        const screenPoints =
          Array.isArray(step.points) && step.points.length >= 2
            ? step.points.map((entry) => normalizedToScreenPoint(bounds, entry.x, entry.y))
            : undefined;
        try {
          if (overlayRects().length && parkSky?.()) await delay(45);
          const vertices = screenPoints ?? [from, to];
          for (const [index, point] of vertices.entries()) {
            alive(started, current);
            await checkPointTarget(point, index === 0, bounds);
          }
          if (request.requireConfirm) {
            const captured = liveCapture ? await liveCapture().catch(() => null) : null;
            await approveLive(
              'drag',
              `Confirm drag from (${from.x},${from.y}) to (${to.x},${to.y})`,
              step,
              captured?.image ? toDataUrl(captured.image, 'image/jpeg') : undefined,
              bounds,
            );
          }
          alive(started, current);
          if (request.binding) await boundPoint(request.binding, step.x, step.y, bounds);
          if (request.destinationBinding)
            await boundPoint(request.destinationBinding, step.toX, step.toY, bounds);
          await nativeInput.drag(from, to, {
            button: step.button ?? 'left',
            modifiers: step.modifiers ?? [],
            ...(screenPoints ? { points: screenPoints } : {}),
            durationMs:
              step.ms ??
              (screenPoints ? Math.min(900, Math.max(200, screenPoints.length * 32)) : 280),
            check: () => alive(started, current),
          });
          await delay(55);
          return {
            note: screenPoints
              ? `Dragged stroke (${screenPoints.length} points) from (${from.x},${from.y}) to (${to.x},${to.y}).`
              : `Dragged (${from.x},${from.y}) to (${to.x},${to.y}).`,
          };
        } finally {
          restoreSky?.();
        }
      }
      if (step.action === 'scroll') {
        try {
          if (step.x != null && step.y != null) {
            const bounds = await getBounds();
            const point = normalizedToScreenPoint(bounds, step.x, step.y);
            await checkPointTarget(point, false, bounds);
            nativeInput.move(point);
          } else {
            await checkFocusedBundle();
          }
          alive(started, current);
          nativeInput.scroll(step.dy ?? 0, step.dx ?? 0);
          await delay(55);
          return {
            note:
              step.dx && !step.dy
                ? `Scrolled ${step.dx > 0 ? 'right' : 'left'}.`
                : `Scrolled ${(step.dy ?? 0) >= 0 ? 'down' : 'up'}.`,
          };
        } finally {
          restoreSky?.();
        }
      }
      if (step.action === 'press') {
        const combo = normalizeLocalShortcut(step.text);
        if (isSystemShortcutLocal(combo, platform))
          throw new Error(`POLICY_DENIED: ${combo} is a system shortcut, so Nodsky sent nothing.`);
        await checkFocusedBundle();
        const hardConfirmKey =
          /^(?:(?:cmd|primary|ctrl)\+(?:q|backspace|delete|shift\+backspace|shift\+delete|opt\+backspace|alt\+backspace)|shift\+delete)$/i.test(
            combo,
          );
        const needsKeyReview =
          hardConfirmKey ||
          request.requireConfirm ||
          (isDangerousLocalKey(combo) && !request.decisionAllowed);
        if (needsKeyReview) {
          const captured = liveCapture ? await liveCapture().catch(() => null) : null;
          const reasonTag = request.confirmReason
            ? ` (${String(request.confirmReason).slice(0, 80)})`
            : '';
          await approveLive(
            'press',
            `Keys: ${combo}${reasonTag}`,
            step,
            captured?.image ? toDataUrl(captured.image, 'image/jpeg') : undefined,
            captured?.bounds ?? (await getBounds()),
          );
        }
        alive(started, current);
        const runPress = () => nativeInput.press(combo);
        if (combo === 'esc' && skyControls?.withEscapePassthrough)
          await skyControls.withEscapePassthrough(async () => runPress());
        else runPress();
        await delay(55);
        return { note: `Pressed ${combo}.` };
      }
      if (step.action === 'type') {
        await checkFocusedBundle();
        if (request.axOnly) {
          const role = String(meta?.focusedRole ?? '').toLowerCase();
          if (role !== 'textfield' && role !== 'searchfield') {
            throw new Error('AX_FOCUS_FAILED: Safe AX field focus changed.');
          }
        } else if (request.requireConfirm) {
          const captured = liveCapture ? await liveCapture().catch(() => null) : null;
          const reasonTag = request.confirmReason
            ? ` (${String(request.confirmReason).slice(0, 80)})`
            : '';
          await approveLive(
            'type',
            `Type ${String(step.text ?? '').length} character(s)${reasonTag}`,
            step,
            captured?.image ? toDataUrl(captured.image, 'image/jpeg') : undefined,
            captured?.bounds ?? (await getBounds()),
          );
        }
        alive(started, current);
        await nativeInput.type(step.text, { check: () => alive(started, current) });
        await delay(55);
        return { note: 'Typed text.' };
      }
      throw new Error(`Unsupported live step: ${String(step.action)}`);
    },
    request: async (request) => {
      if (platform === 'darwin' && requestPermission)
        await requestPermission(request.which === 'screen' ? 'screen' : 'accessibility');
      else await run(['permissions', request.which === 'screen' ? '--guide' : '--request']);
      return permissions();
    },
    apps: async () => ({
      apps: await Promise.all(
        (await run(['list-apps'])).apps.map(async (app) => ({
          pid: app.pid,
          bundle:
            app.bundle_id ??
            (platform === 'linux' ? '' : (await bundleIdForPid(app.pid)) || app.name),
          ...(platform === 'linux'
            ? {
                program: sandboxed
                  ? ''
                  : await readlink(`/proc/${app.pid}/exe`).then(basename, () => ''),
              }
            : platform === 'win32'
              ? { program: app.name }
              : {}),
          name: app.name,
        })),
      ),
    }),
    windows: async (request) => ({
      windows: (await run(['list-windows', '--app', appArg(request)]))
        .filter((window) => window.pid === request.pid && window.accessible !== false)
        .map((window) => ({
          id: window.id,
          title: window.title ?? '',
          ...(window.visible === false ? { hidden: true } : {}),
        })),
    }),
    locate: async (request) => {
      const { bundle, name, program } = await locate(request);
      return { bundle, name, program };
    },
    open: async (request) => {
      if (request.url !== undefined) {
        const url = new URL(request.url);
        if (
          platform !== 'darwin' ||
          ![
            'com.google.Chrome',
            'com.apple.Safari',
            'org.mozilla.firefox',
            'com.microsoft.edgemac',
            'com.brave.Browser',
          ].includes(request.bundle) ||
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          url.port ||
          url.href !== request.url
        )
          throw new Error('POLICY_DENIED: Unsupported browser or address.');
        await run(['-b', request.bundle, url.href], undefined, launchEntry);
        await delay(400);
        const windows = await run(['list-windows', '--app', request.bundle]).catch(() => []);
        const visible = (Array.isArray(windows) ? windows : []).filter(
          (item) => item.visible !== false && item.accessible !== false,
        );
        const activeWindow = visible.find((item) => item.is_focused) ?? visible[0];
        const meta = axAccess ? await axAccess.run('focusedMeta') : null;
        return {
          ...(activeWindow
            ? {
                pid: activeWindow.pid,
                windowId: activeWindow.id,
                title: activeWindow.title ?? '',
                bounds: activeWindow.bounds,
              }
            : {}),
          ...(meta?.documentUrl ? { documentUrl: meta.documentUrl } : {}),
        };
      }
      if (platform === 'darwin')
        return { pid: (await run(['launch', check(request.bundle, appName, 'app')])).pid };
      const found = await locate(request);
      if (platform === 'win32') return { pid: (await run(['launch', found.path])).pid };
      const before = new Set((await run(['list-apps'])).apps.map((app) => app.pid));
      await run(['launch', found.entry], undefined, launchEntry);
      for (let attempt = 0; attempt < 40; attempt++) {
        await delay(250);
        for (const app of (await run(['list-apps'])).apps)
          if (
            app.bundle_id === found.bundle ||
            (!before.has(app.pid) &&
              (await readlink(`/proc/${app.pid}/exe`).then(basename, () => '')) === found.program)
          )
            return { pid: app.pid };
      }
      throw new Error(
        `ACTION_FAILED: ${found.name} was started but its window didn't appear within 10 seconds. List apps to find it.`,
      );
    },
    snapshot: (request) =>
      observe(request, async () => {
        const args = request.ref
          ? ['snapshot', '--root', check(request.ref, ref, 'ref')]
          : [
              'snapshot',
              ...scope(request),
              ...(request.menu ? ['--surface', await menuBar()] : []),
              ...(request.skeleton ? ['--skeleton'] : []),
            ];
        const data = await run([...args, '-i', '--compact', ...deadline]);
        return { tree: data.tree };
      }),
    inspect: async (request) => {
      const read = async () =>
        inspectResult(
          await run(inspectArgs(request)),
          platform === 'darwin' && Boolean(request.menu),
          request.control,
        );
      if (!request.focus) return observe(request, read);
      const window = await windowOf(request);
      if (!window) throw new Error('STALE_REF: That window is gone.');
      return focused(request, window, read);
    },
    find: (request) =>
      observe(request, () =>
        run([
          'find',
          ...scope(request),
          ...(request.text ? ['--text', check(request.text, appName, 'text')] : []),
          ...(request.role ? ['--role', check(request.role, /^[a-z]{1,40}$/, 'role')] : []),
          ...deadline,
        ]),
      ),
    screenshot: async (request) => {
      const state = await permissionStates();
      if (state?.screen === 'denied' || state?.accessibility === 'denied') {
        const missing = [
          ...(state.accessibility === 'denied' ? ['Accessibility'] : []),
          ...(state.screen === 'denied' ? ['Screen Recording'] : []),
        ].join(' and ');
        throw new Error(
          `PERM_DENIED: macOS ${missing} permission is denied for Nod. Grant ${missing} in System Settings > Privacy & Security, then retry.`,
        );
      }
      const runScreenshot = () => screenshot(request);
      if (request.screen !== undefined) return runScreenshot();
      return observe(request, runScreenshot);
    },
    click_at: async (request) => {
      frameCache.clear();
      const point = { x: Number(request.x), y: Number(request.y) };
      const hit = await verifyPointDelivery(request, point, request.expectedWindow, {
        action:
          request.count === 2
            ? 'double_click'
            : request.button === 'right'
              ? 'right_click'
              : 'click',
        x: request.nx ?? 500,
        y: request.ny ?? 500,
      });
      await ensurePointFocus(hit, request);
      const button = ['left', 'right', 'middle'].includes(request.button) ? request.button : 'left';
      const count = request.count === 2 ? 2 : 1;
      const modifiers = Array.isArray(request.modifiers)
        ? request.modifiers.filter((item) => ['shift', 'meta', 'cmd', 'ctrl', 'alt'].includes(item))
        : [];
      if (nativeInput) {
        const start = request.fromPoint ?? point;
        await movePointerWithEasing(nativeInput, start, point, { slow: slowPointer() });
        await delay(15);
        nativeInput.click(point, button, count, modifiers);
        return { done: true, backend: nativeInput.backend, windowId: hit.id, pid: hit.pid };
      }
      const args = [
        'mouse-click',
        '--xy',
        `${Math.round(point.x)},${Math.round(point.y)}`,
        '--button',
        button,
        '--count',
        String(count),
        ...modifiers.flatMap((mod) => ['--modifiers', mod]),
        '--headed',
      ];
      return run(args);
    },
    hover_at: async (request) => {
      const point = { x: Number(request.x), y: Number(request.y) };
      const hit = await verifyPointDelivery(request, point, request.expectedWindow, {
        action: 'hover_at',
        x: request.nx ?? 500,
        y: request.ny ?? 500,
      });
      if (nativeInput) {
        const start = request.fromPoint ?? point;
        await movePointerWithEasing(nativeInput, start, point, { slow: slowPointer() });
        return { done: true, backend: nativeInput.backend, windowId: hit.id, pid: hit.pid };
      }
      return run([
        'mouse-move',
        '--xy',
        `${Math.round(point.x)},${Math.round(point.y)}`,
        '--headed',
      ]);
    },
    drag_at: async (request) => {
      frameCache.clear();
      const from = { x: Number(request.x), y: Number(request.y) };
      const to = { x: Number(request.toX), y: Number(request.toY) };
      const fromHit = await verifyPointDelivery(request, from, request.expectedWindow, {
        action: 'drag_at',
        x: request.nx ?? 500,
        y: request.ny ?? 500,
      });
      const toHit = await verifyPointDelivery(request, to, request.expectedDropWindow);
      await ensurePointFocus(fromHit, request);
      const durationMs =
        typeof request.durationMs === 'number'
          ? Math.max(80, Math.min(2000, Math.round(request.durationMs)))
          : 280;
      if (nativeInput) {
        const current = steps.getStore();
        await nativeInput.drag(from, to, {
          durationMs,
          check: () => alive(current?.generation ?? generation, current),
        });
        return {
          done: true,
          backend: nativeInput.backend,
          windowId: fromHit.id,
          toWindowId: toHit.id,
        };
      }
      return run([
        'drag',
        '--from-xy',
        `${Math.round(from.x)},${Math.round(from.y)}`,
        '--to-xy',
        `${Math.round(to.x)},${Math.round(to.y)}`,
        '--duration',
        String(durationMs),
        '--headed',
      ]);
    },
    scroll_at: async (request) => {
      frameCache.clear();
      const point = { x: Number(request.x), y: Number(request.y) };
      const hit = await verifyPointDelivery(request, point, request.expectedWindow, {
        action: 'scroll_at',
        x: request.nx ?? 500,
        y: request.ny ?? 500,
      });
      const direction = check(
        String(request.direction ?? 'down'),
        /^(up|down|left|right)$/,
        'direction',
      );
      const amount = Number(check(String(request.amount ?? 3), /^(?:[1-9]|1[0-9]|20)$/, 'amount'));
      const dx = direction === 'right' ? amount : direction === 'left' ? -amount : 0;
      const dy = direction === 'up' ? amount : direction === 'down' ? -amount : 0;
      if (nativeInput) {
        nativeInput.move(point);
        nativeInput.scroll(-dy * 40, -dx * 40);
        return { done: true, backend: nativeInput.backend, windowId: hit.id, pid: hit.pid };
      }
      return run([
        'mouse-wheel',
        '--x',
        String(Math.round(point.x)),
        '--y',
        String(Math.round(point.y)),
        '--dx',
        String(dx),
        '--dy',
        String(dy),
        '--headed',
      ]);
    },
    window_action: async (request) => {
      frameCache.clear();
      const operation = check(
        request.operation,
        /^(focus|move|resize|minimize|maximize|restore)$/,
        'window operation',
      );
      const targetScope = scope(request);
      if (operation === 'focus') return run(['focus-window', ...targetScope]);
      if (operation === 'move') {
        const x = Number(request.x);
        const y = Number(request.y);
        if (!Number.isFinite(x) || !Number.isFinite(y))
          throw new Error('INVALID: Window move requires numeric x and y.');
        return run(['move-window', ...targetScope, `--x=${Math.round(x)}`, `--y=${Math.round(y)}`]);
      }
      if (operation === 'resize') {
        const width = Number(request.width);
        const height = Number(request.height);
        if (!Number.isFinite(width) || !Number.isFinite(height) || width < 100 || height < 100)
          throw new Error('INVALID: Window resize requires width and height >= 100.');
        return run([
          'resize-window',
          ...targetScope,
          '--width',
          String(Math.round(width)),
          '--height',
          String(Math.round(height)),
        ]);
      }
      return run([operation, ...targetScope]);
    },
    copy_region: async (request) => {
      if (!copyImageToClipboard || !createImage)
        throw new Error('ACTION_NOT_SUPPORTED: Region clipboard copy requires the desktop app.');
      const shot = await operations.screenshot({ screen: request.screen ?? 0 });
      const img = createImage(toDataUrl(shot.image, shot.mimeType));
      const { width, height } = img.getSize();
      const x = Math.floor((width * Number(request.x)) / 1000);
      const y = Math.floor((height * Number(request.y)) / 1000);
      const w = Math.max(1, Math.floor((width * Number(request.w)) / 1000));
      const h = Math.max(1, Math.floor((height * Number(request.h)) / 1000));
      const cropped = img.crop({ x, y, width: w, height: h });
      await copyImageToClipboard(cropped.toPNG());
      return { copied: true, width: w, height: h };
    },
    annotate: async (request) => {
      if (!overlay)
        throw new Error('ACTION_NOT_SUPPORTED: Screen annotations require the desktop app.');
      await overlay.show(
        {
          action: request.kind,
          x: request.x,
          y: request.y,
          w: request.w,
          h: request.h,
          text: request.text,
        },
        request.displayBounds,
      );
      return { done: true };
    },
    double_click: (request) =>
      act(request, ['double-click', check(request.ref, ref, 'ref')], { front: true }),
    right_click: (request) => act(request, ['right-click', check(request.ref, ref, 'ref')]),
    hover: (request) => act(request, ['hover', check(request.ref, ref, 'ref')], { front: true }),
    drag: (request) => {
      if (!request.drop || !request.control || !request.window || !request.expected)
        throw new Error('INVALID: Drag needs two checked controls and a window.');
      return act(
        request,
        ['drag', '--from', check(request.ref, ref, 'ref'), '--to', check(request.to, ref, 'ref')],
        { front: true },
      );
    },
    scroll: (request) =>
      act(request, [
        'scroll',
        check(request.ref, ref, 'ref'),
        '--direction',
        check(request.direction, /^(up|down|left|right)$/, 'direction'),
        '--amount',
        check(String(request.amount), /^(?:[1-9]|1[0-9]|20)$/, 'amount'),
      ]),
    press: (request) => act(request, ['click', check(request.ref, ref, 'ref')]),
    focus: (request) =>
      act(request, ['focus', check(request.ref, ref, 'ref')], { front: platform === 'win32' }),
    select: (request) =>
      act(request, [
        'select',
        check(request.ref, ref, 'ref'),
        check(request.option, appName, 'option'),
      ]),
    set_value: (request) =>
      act(request, ['set-value', check(request.ref, ref, 'ref'), '--stdin'], {
        input: String(request.text ?? ''),
      }),
    type,
    key: async (request) => {
      const checkedKeys = check(request.keys, keys, 'keys');
      const runKey = async () => {
        if (request.fastKey && nativeInput && platform === 'darwin' && !request.expected) {
          const meta = axAccess ? await axAccess.run('focusedMeta') : null;
          if (meta?.secure)
            throw new Error('POLICY_DENIED: A password field has focus, so this step did not run.');
          const win = await windowOf({
            app: request.app,
            bundle: request.bundle,
            window: request.window,
          });
          if (!win) throw new Error('STALE_REF: The target window is no longer open.');
          if (!win.is_focused)
            await run([
              'focus-window',
              ...scope({ app: request.app, bundle: request.bundle, window: request.window }),
            ]);
          nativeInput.press(checkedKeys);
          return { done: true, backend: nativeInput.backend };
        }
        return act(request, ['press', checkedKeys, ...scope(request)], {
          front: platform === 'win32',
        });
      };
      if (checkedKeys.trim().toLowerCase() === 'escape' && skyControls?.withEscapePassthrough)
        return skyControls.withEscapePassthrough(runKey);
      return runKey();
    },
  };

  async function menuBar() {
    surfaces ??= (await run(['status'])).supported_surfaces ?? [];
    if (!surfaces.includes('menubar'))
      throw new Error(
        'ACTION_NOT_SUPPORTED: This computer has no separate menu bar; the menus are in the window.',
      );
    return 'menubar';
  }

  async function locate(request) {
    if (platform === 'darwin') {
      const bundle = check(request.bundle, /^[A-Za-z0-9.-]{1,200}$/, 'bundle ID');
      const path = (await output('/usr/bin/mdfind', [`kMDItemCFBundleIdentifier == "${bundle}"`]))
        .split('\n')
        .find((line) => line.endsWith('.app'));
      if (!path) throw new Error('No app with that bundle ID is installed.');
      return { bundle, name: path.split('/').at(-1).slice(0, -4) };
    }
    if (platform === 'win32') {
      const name = check(request.bundle, programName, 'program name').replace(/\.exe$/i, '');
      const root = process.env.SystemRoot ?? 'C:\\Windows';
      const registered = () =>
        Promise.all(
          ['HKCU', 'HKLM'].map(async (hive) =>
            (
              await output('reg', [
                'query',
                `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${name}.exe`,
                '/ve',
              ])
            )
              .match(/REG_(?:EXPAND_)?SZ\s+"?([^"\r\n]+?)"?\s*$/m)?.[1]
              ?.replace(/%([^%]+)%/g, (whole, variable) => process.env[variable] ?? whole),
          ),
        );
      for (const paths of [
        async () => [join(root, 'System32', `${name}.exe`), join(root, `${name}.exe`)],
        registered,
      ])
        for (const path of (await paths()).filter(Boolean)) {
          const windowed = await windowsProgram(path);
          if (windowed === undefined) continue;
          if (!windowed) throw new Error(`${name} is not a windowed app, so Nod never starts it.`);
          return { bundle: `${name}.exe`, name, path, program: basename(path) };
        }
      throw new Error(`No program named ${name} is installed. Use the name of its .exe file.`);
    }
    if (sandboxed)
      throw new Error(
        'ACTION_NOT_SUPPORTED: Nod runs in a Flatpak sandbox, so it can only use apps that are already open. Ask the owner to open the app, then try again.',
      );
    const id = check(request.bundle, desktopId, 'desktop ID').replace(/\.desktop$/, '');
    const directories = [
      process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'),
      ...(process.env.XDG_DATA_DIRS ?? '/usr/local/share:/usr/share').split(':'),
    ];
    for (const directory of directories) {
      const path = join(directory, 'applications', `${id}.desktop`);
      const entry = await readFile(path, 'utf8').catch(() => undefined);
      if (entry === undefined) continue;
      const fields = Object.fromEntries(
        (entry.split(/^\[/m).find((section) => section.startsWith('Desktop Entry]')) ?? '')
          .split('\n')
          .map((line) => line.match(/^([A-Za-z]+)=(.*)$/))
          .filter(Boolean)
          .map((match) => [match[1], match[2].trim()]),
      );
      if (fields.Type !== 'Application' || fields.Hidden === 'true')
        throw new Error(`${id} is not an app Nod can open.`);
      if (fields.Terminal === 'true' || /(^|;)TerminalEmulator(;|$)/.test(fields.Categories ?? ''))
        throw new Error(`${fields.Name ?? id} runs in a terminal, so Nod never opens it.`);
      if (refusedCategories.test(fields.Categories ?? ''))
        throw new Error(
          `${fields.Name ?? id} is a system, settings or file manager app, so Nod never opens it.`,
        );
      return {
        bundle: id,
        name: fields.Name || id,
        program: launcher(fields.Exec),
        entry: path,
      };
    }
    throw new Error(
      `No app with the desktop ID ${id} is installed. Use the ID from its .desktop file, such as org.gnome.TextEditor.`,
    );
  }

  let ready;
  async function operate(request) {
    const operation = operations[request?.op];
    if (!operation) throw new Error(`Unknown computer use step ${String(request?.op)}.`);
    const needsBinary = ![
      'annotate',
      'focused_meta',
      'check_field',
      'live_wallpaper',
      'control_hints',
      'review',
      'live_capture',
      'live_step',
      'resolve_review',
    ].includes(request.op);
    if (needsBinary) {
      await access(binary, constants.X_OK).catch(() => {
        throw new Error(`agent-desktop is missing at ${binary}.`);
      });
    }
    ready ??= mkdir(home, { recursive: true, mode: 0o700 }).then(() => chmod(home, 0o700));
    await ready.catch((error) => {
      ready = undefined;
      throw error;
    });
    try {
      return await (appSteps.has(request.op)
        ? shown(request, () => operation(request))
        : operation(request));
    } catch (error) {
      throw await enrichInventoryTimeout(error);
    }
  }

  return {
    cancel,
    frameCache,
    clearDisplayCache,
    async request(request) {
      if (request?.op === 'cancel') return cancel(request.step).then(() => ({}));
      const current = {
        cancelled: false,
        generation,
        children: new Set(),
        deadline: typeof request?.deadline === 'number' ? request.deadline : undefined,
      };
      const step = typeof request?.step === 'string' ? request.step : undefined;
      if (step) active.set(step, current);
      try {
        return await steps.run(current, () => operate(request));
      } finally {
        if (step) active.delete(step);
      }
    },
  };
}
