import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { DesktopControl } from '../ports/desktop.ts';
import { IntegrationError } from './integration-connection.ts';
import { addKeepOut, removeKeepOut } from './keep-out.ts';
import { assertStartedByOwner as startedByOwner, type OwnedTurn } from './owner-started.ts';
import { redactSecretText } from './redaction.ts';

type Query = Pick<Pool, 'query'>;

const keepOutLimit = 100;
const grantLimit = 20;
const rootLimit = 50;
const refLimit = 5_000;
const treeChars = 24_000;
const pid = z.number().int().positive();
const ref = z
  .string()
  .regex(/^@[a-z0-9]{6,32}:e\d{1,7}$/, 'Use a ref like @s8f3k2p9:e12 from your latest snapshot.');
const window = z
  .string()
  .regex(/^[A-Za-z0-9:._-]{1,200}$/)
  .optional();
const scope = { ref, pid: pid.optional(), window };
const bundle = z.string().min(1).max(255);
const nativeBrowsers = new Set([
  'com.google.Chrome',
  'com.apple.Safari',
  'org.mozilla.firefox',
  'com.microsoft.edgemac',
  'com.brave.Browser',
]);
const frameLimit = 20;
const frameTtlMs = 30_000;
const frameId = z.string().regex(/^f-[a-f0-9]{16}$/);
const coord = z.number().finite().min(0).max(1000);
const positiveExtent = z.number().finite().positive().max(1000);
const pointerActions = new Set<Action>([
  'COMPUTER_CLICK_AT',
  'COMPUTER_HOVER_AT',
  'COMPUTER_DRAG_AT',
  'COMPUTER_SCROLL_AT',
]);
const schemas = {
  COMPUTER_APPS: z.object({}).strict(),
  COMPUTER_DISPLAYS: z.object({}).strict(),
  COMPUTER_OPEN: z.object({ bundle, url: z.string().url().max(4096).optional() }).strict(),
  COMPUTER_SNAPSHOT: z
    .object({ pid, window, ref: ref.optional(), menu: z.boolean().optional() })
    .strict(),
  COMPUTER_FIND: z
    .object({
      pid,
      window,
      text: z.string().min(1).max(200).optional(),
      role: z
        .string()
        .regex(/^[a-z]{1,40}$/)
        .optional(),
    })
    .strict()
    .refine((input) => input.text || input.role, 'Name the text or role to find.'),
  COMPUTER_SCREENSHOT: z.union([
    z.object({ pid, window }).strict(),
    z.object({ screen: z.number().int().min(0).max(16) }).strict(),
  ]),
  COMPUTER_CLICK_AT: z
    .object({
      frame: frameId,
      x: coord,
      y: coord,
      button: z.enum(['left', 'right', 'middle']).optional(),
      count: z.union([z.literal(1), z.literal(2)]).optional(),
      modifiers: z
        .array(z.enum(['shift', 'meta', 'cmd', 'ctrl', 'alt']))
        .max(4)
        .optional(),
    })
    .strict(),
  COMPUTER_HOVER_AT: z.object({ frame: frameId, x: coord, y: coord }).strict(),
  COMPUTER_DRAG_AT: z
    .object({
      frame: frameId,
      x: coord,
      y: coord,
      toX: coord,
      toY: coord,
      durationMs: z.number().int().min(80).max(2000).optional(),
    })
    .strict(),
  COMPUTER_SCROLL_AT: z
    .object({
      frame: frameId,
      x: coord,
      y: coord,
      direction: z.enum(['up', 'down', 'left', 'right']),
      amount: z.number().int().min(1).max(20).default(3),
    })
    .strict(),
  COMPUTER_WINDOW: z
    .object({
      pid,
      window: z.string().regex(/^[A-Za-z0-9:._-]{1,200}$/),
      operation: z.enum(['focus', 'move', 'resize', 'minimize', 'maximize', 'restore']),
      x: z.number().finite().min(-20_000).max(20_000).optional(),
      y: z.number().finite().min(-20_000).max(20_000).optional(),
      width: z.number().int().min(100).max(20_000).optional(),
      height: z.number().int().min(100).max(20_000).optional(),
    })
    .strict()
    .refine(
      (input) =>
        (input.operation !== 'move' || (input.x !== undefined && input.y !== undefined)) &&
        (input.operation !== 'resize' || (input.width !== undefined && input.height !== undefined)),
      'Supply x and y for move, or width and height for resize.',
    ),
  COMPUTER_COPY_REGION: z
    .object({
      frame: frameId,
      x: coord,
      y: coord,
      w: positiveExtent,
      h: positiveExtent,
    })
    .strict()
    .refine(
      (input) => input.x + input.w <= 1000 && input.y + input.h <= 1000,
      'Region exceeds frame.',
    ),
  COMPUTER_ANNOTATE: z
    .object({
      kind: z.enum(['label', 'box', 'line']),
      x: coord,
      y: coord,
      w: positiveExtent.optional(),
      h: positiveExtent.optional(),
      text: z.string().max(200).optional(),
      screen: z.number().int().min(0).max(16).optional(),
    })
    .strict()
    .refine(
      (input) =>
        input.kind === 'label' ||
        (input.w !== undefined &&
          input.h !== undefined &&
          input.x + input.w <= 1000 &&
          input.y + input.h <= 1000),
      'Box and line require valid w and h within the screen.',
    ),
  COMPUTER_DOUBLE_CLICK: z.object({ ...scope }).strict(),
  COMPUTER_RIGHT_CLICK: z.object({ ...scope }).strict(),
  COMPUTER_HOVER: z.object({ ...scope }).strict(),
  COMPUTER_SCROLL: z
    .object({
      ...scope,
      direction: z.enum(['up', 'down', 'left', 'right']),
      amount: z.number().int().min(1).max(20).default(3),
    })
    .strict(),
  COMPUTER_DRAG: z.object({ ...scope, to: ref }).strict(),
  COMPUTER_PRESS: z.object({ ...scope }).strict(),
  COMPUTER_FOCUS: z.object({ ...scope }).strict(),
  COMPUTER_SELECT: z.object({ ...scope, option: z.string().min(1).max(200) }).strict(),
  COMPUTER_SET_VALUE: z.object({ ...scope, text: z.string().max(100_000) }).strict(),
  COMPUTER_TYPE: z.object({ ...scope, text: z.string().min(1).max(10_000) }).strict(),
  COMPUTER_KEY: z.object({ pid, window, keys: z.string().min(1).max(40) }).strict(),
  COMPUTER_KEEP_OUT: z.object({ bundle: z.string().trim().min(1).max(200) }).strict(),
};
type Action = keyof typeof schemas;
const observing = new Set<Action>([
  'COMPUTER_APPS',
  'COMPUTER_DISPLAYS',
  'COMPUTER_SNAPSHOT',
  'COMPUTER_FIND',
  'COMPUTER_SCREENSHOT',
  'COMPUTER_ANNOTATE',
]);
const dangerousControl =
  /\b(delete|remove|erase|trash|empty trash|discard|reset|wipe|clear all|format|uninstall|destroy|purge|send|submit|publish|post|reply|forward|buy|purchase|pay|checkout|order|place order|transfer|withdraw|donate|subscribe|unsubscribe|cancel plan|cancel subscription|close account|sign out|log out|quit|force quit|shut down|restart|overwrite|replace all|share|invite|export|approve|grant|allow|authorize|confirm|revoke|decline|reject|terminate|kill)\b/i;
const fastNavKeys = /^(?:tab|shift\+tab|escape|esc|left|right|up|down|home|end|pageup|pagedown)$/i;
const dangerousKeys =
  /^(?:enter|return|(?:cmd|primary|ctrl)\+(?:w|q|backspace|delete|enter|return|shift\+backspace|shift\+delete|opt\+backspace|alt\+backspace)|shift\+delete)$/i;
const findLimit = 40;
const targeted = new Set<Action>([
  'COMPUTER_DOUBLE_CLICK',
  'COMPUTER_RIGHT_CLICK',
  'COMPUTER_HOVER',
  'COMPUTER_SCROLL',
  'COMPUTER_DRAG',
  'COMPUTER_PRESS',
  'COMPUTER_FOCUS',
  'COMPUTER_SELECT',
  'COMPUTER_SET_VALUE',
  'COMPUTER_TYPE',
]);
const beforeDelivery =
  /^(OWNER_ACTIVE|STALE_REF|ACTION_NOT_SUPPORTED|POLICY_DENIED|AMBIGUOUS_TARGET|PERM_DENIED|STOPPED|INVALID):/;
const step = (action: Action) => action.slice('COMPUTER_'.length).toLowerCase();
type Rect = { x: number; y: number; width: number; height: number };
type FrameRecord = {
  frameId: string;
  kind: 'screen' | 'window';
  capturedAtMs: number;
  capturedAt: string;
  hash?: string;
  image?: string;
  displayIndex: number;
  displayId: string;
  displayBounds: Rect;
  scale: number;
  width: number;
  height: number;
  pid?: number;
  bundle?: string;
  app?: string;
  windowId?: string;
  windowTitle?: string;
  windowBounds?: Rect;
};
type PointHit = {
  pid: number;
  bundle: string;
  app: string;
  windowId: string;
  title: string;
  bounds: Rect;
  focused?: boolean;
  secure?: boolean;
  documentUrl?: string;
};
type BrowserTab = {
  bundle: string;
  pid?: number;
  windowId?: string;
  title?: string;
  url: string;
  origin: string;
};
export const computerInternalArgs = [
  'pid',
  'ref',
  'to',
  'window',
  'windowBinding',
  'pointBinding',
  'frame',
];
export const computerRequestArgs = [
  ...computerInternalArgs,
  'windowContext',
  'typedKey',
  'typedInApp',
  'typedInAppIncomplete',
  'replacesText',
  'windowContextIncomplete',
];
const systemKeys = new Set([
  'cmd+shift+esc',
  'cmd+shift+q',
  'cmd+opt+shift+q',
  'cmd+ctrl+q',
  'cmd+opt+esc',
  'cmd+space',
  'ctrl+space',
  'cmd+tab',
  'cmd+shift+tab',
  'cmd+opt+d',
  'cmd+ctrl+f',
  'cmd+opt+shift+esc',
  'cmd+shift+3',
  'cmd+shift+4',
  'cmd+shift+5',
  'cmd+shift+6',
  'cmd+ctrl+shift+3',
  'cmd+ctrl+shift+4',
  'cmd+ctrl+power',
  'ctrl+opt+power',
  'cmd+opt+power',
  'ctrl+up',
  'ctrl+down',
  'ctrl+left',
  'ctrl+right',
]);
const otherSystemKeys = new Set([
  'opt+space',
  'opt+tab',
  'opt+shift+tab',
  'ctrl+opt+tab',
  'ctrl+esc',
  'opt+f1',
  'ctrl+opt+backspace',
  'opt+f2',
  'opt+f3',
  'opt+f4',
  'ctrl+opt+delete',
  'ctrl+opt+del',
  'ctrl+shift+esc',
  'ctrl+opt+t',
  'ctrl+opt+l',
  'ctrl+opt+up',
  'ctrl+opt+down',
  'ctrl+opt+left',
  'ctrl+opt+right',
  'print',
  'shift+print',
  'opt+print',
  ...Array.from({ length: 12 }, (_, index) => `ctrl+opt+f${index + 1}`),
]);
const modifierNames: Record<string, string> = {
  command: 'cmd',
  meta: 'cmd',
  super: 'cmd',
  win: 'cmd',
  windows: 'cmd',
  lwin: 'cmd',
  rwin: 'cmd',
  logo: 'cmd',
  mod4: 'cmd',
  '⌘': 'cmd',
  control: 'ctrl',
  ctl: 'ctrl',
  '⌃': 'ctrl',
  option: 'opt',
  alt: 'opt',
  '⌥': 'opt',
  '⇧': 'shift',
  escape: 'esc',
};
const systemMenu =
  /^(apple|services|restart|shut down|log out\b.*|lock screen|force quit\b.*|system settings|system preferences|sleep|about this mac|recent items)(…|\.\.\.)?$/i;

export function systemShortcut(keys: string, platform: string = process.platform) {
  const parts = keys
    .toLowerCase()
    .replace(/\s/g, '')
    .split('+')
    .map((part) => modifierNames[part.trim()] ?? part.trim());
  const key = parts.pop() ?? '';
  const pressed = [...parts, key];
  return (
    (platform !== 'darwin' &&
      (pressed.includes('cmd') || pressed.includes('print') || pressed.includes('sysrq'))) ||
    [...(platform === 'darwin' ? systemKeys : otherSystemKeys)].some((blocked) => {
      const needed = blocked.split('+');
      return needed.at(-1) === key && needed.slice(0, -1).every((part) => parts.includes(part));
    })
  );
}

function leaf(id: string) {
  return id.trim().toLowerCase().split(/[\\/]/).at(-1) ?? '';
}

export function appKey(id: string) {
  return leaf(id).replace(/\.(exe|desktop)$/, '');
}

const blockedApps: Array<[RegExp, string]> = [
  [/^(dev\.nod\.desktop(\..+)?|com\.github\.electron|io\.n8n\.nod|nod)$/, 'Nod itself'],
  [
    /^(com\.apple\.terminal|com\.googlecode\.iterm2|dev\.warp\.warp.*|com\.mitchellh\.ghostty|net\.kovidgoyal\.kitty|(io|org)\.alacritty|co\.zeit\.hyper|com\.github\.wez\.wezterm|org\.wezfurlong\.wezterm|com\.raphaelamorim\.rio|org\.tabby|wt|windowsterminal|cmd|powershell(_ise)?|pwsh|conhost|openconsole|wsl|bash|mintty|org\.gnome\.terminal|org\.gnome\.console|org\.gnome\.ptyxis|ptyxis|kgx|gnome-terminal(-server)?|org\.kde\.konsole|konsole|org\.kde\.yakuake|yakuake|guake|xterm|uxterm|com\.gexperts\.tilix|tilix|terminator|kitty|alacritty|wezterm|xfce4-terminal|lxterminal|terminology|foot|x-terminal-emulator)$/,
    'a terminal',
  ],
  [
    /^(com\.apple\.scripteditor2|com\.apple\.automator|com\.apple\.shortcuts|com\.raycast\.macos|com\.runningwithcrayons\.alfred|com\.docker\.docker|docker desktop|wscript|cscript|mshta|rundll32|regsvr32|org\.python\..*|python[w0-9.]*|node)$/,
    'an app that runs scripts or commands',
  ],
  [
    /^(com\.apple\.systempreferences|com\.apple\.settings|com\.apple\.keychainaccess|com\.apple\.activitymonitor|com\.apple\.diskutility|com\.apple\.securityagent|com\.apple\.migrateassistant|com\.apple\.installer|com\.apple\.loginwindow|systemsettings|control|mmc|regedit|regedt32|taskmgr|gpedit|msconfig|secpol|lusrmgr|compmgmt|services|eventvwr|devmgmt|diskmgmt|consent|credentialuibroker|logonui|lockapp|org\.gnome\.settings|gnome-control-center|org\.kde\.systemsettings|org\.gnome\.seahorse\.application|seahorse|org\.gnome\.diskutility|gnome-disks|org\.gnome\.systemmonitor|gnome-system-monitor|org\.kde\.plasma-systemmonitor|org\.kde\.kwalletmanager5?|kwalletmanager5?|polkit-.*|org\.gnome\.software|software-properties-.*|synaptic|sechealthui|securityhealthsystray|gcr-prompter|pinentry.*|quickassist|msra|mstsc|logoff|tsdiscon|shutdown|schtasks|certutil|reg|sc|net1?|wmic|msiexec|systemreset|rstrui|credwiz|systemproperties.*|msdt|resmon|perfmon|netplwiz|useraccountcontrolsettings|rekeywiz|sysdm)$/,
    'system settings or security',
  ],
  [
    /^(searchhost|searchapp|searchui|startmenuexperiencehost|shellexperiencehost|applicationframehost|gnome-shell|org\.gnome\.shell.*|plasmashell|krunner|org\.kde\.krunner)$/,
    'the system shell or search, which can start any app',
  ],
  [
    /^(com\.apple\.finder|explorer|org\.gnome\.nautilus|nautilus|org\.kde\.dolphin|dolphin|nemo|thunar|pcmanfm|caja)$/,
    'a file manager; use the files tool for local files',
  ],
  [
    /(^com\.apple\.passwords$)|1password|onepassword|bitwarden|dashlane|lastpass|keepass|nordpass|enpass|proton\.pass|keeper/,
    'a password manager',
  ],
  [/ledger\.live|exodus|electrum|trezor|metamask|phantom|wallet/, 'a crypto wallet'],
];
const viewOnlyApps: Array<[RegExp, string]> = [
  [
    /^(com\.google\.chrome.*|com\.apple\.safari.*|company\.thebrowser\..*|org\.mozilla\.(?!thunderbird).*|com\.microsoft\.edge.*|com\.brave\.browser.*|com\.operasoftware\..*|com\.vivaldi\..*|app\.zen-browser\..*|com\.kagi\..*|ai\.perplexity\..*|com\.openai\.atlas.*|org\.chromium\..*|chrome|google-chrome(-stable|-beta)?|chromium(-browser)?|msedge|microsoft-edge(-stable)?|firefox(-esr)?|brave(-browser)?|opera|vivaldi(-stable)?|arc|librewolf|zen|org\.gnome\.epiphany|epiphany)$/,
    "a web browser; use Nod's own browser for websites",
  ],
  [
    /^(com\.microsoft\.vscode.*|com\.visualstudio\.code.*|com\.todesktop\..*|com\.exafunction\..*|dev\.zed\..*|com\.jetbrains\..*|com\.apple\.dt\.xcode|com\.stablyai\.orca|code(-insiders)?|cursor|windsurf|zed|devenv|jetbrains-.*|idea64|pycharm64|webstorm64)$/,
    'a code editor that can run commands',
  ],
];

type Window = { id: string; title: string; hidden?: boolean };
type App = {
  pid: number;
  bundle: string;
  program?: string;
  name: string;
  windows?: Window[];
  windowsError?: string;
};
type Identity = { bundle: string; program?: string; name: string; pid?: number };
type Node = {
  role?: string;
  name?: string | null;
  value?: string | null;
  ref_id?: string;
  states?: string[];
  available_actions?: string[];
  children?: Node[];
  children_count?: number;
};
type Control = {
  bundle: string;
  program?: string;
  pid?: number;
  app: string;
  window: string;
  windowId?: string;
  menu: boolean;
  role: string;
  name: string;
  secure: boolean;
};
export type ComputerPrepared = Record<string, unknown> & {
  app?: Identity;
  control?: { role: string; name: string; window: string };
  windowBinding?: {
    state: string;
    window?: string;
    menu?: boolean;
    focus?: string;
    target?: { role: string; name: string };
  };
};
type Refusal = IntegrationError & { notRun?: boolean };

export function isComputerAction(action: string): action is Action {
  return Object.hasOwn(schemas, action);
}

export function computerAppRule(bundleId: string, keptOut: string[] = []) {
  const names = [appKey(bundleId), leaf(bundleId)];
  const matches = (pattern: RegExp) => names.some((name) => pattern.test(name));
  if (keptOut.some((entry) => names.includes(appKey(entry))))
    return { kind: 'blocked' as const, why: 'an app the owner keeps Nod out of' };
  for (const [pattern, why] of blockedApps)
    if (matches(pattern)) return { kind: 'blocked' as const, why };
  for (const [pattern, why] of viewOnlyApps)
    if (matches(pattern)) return { kind: 'view' as const, why };
  return { kind: 'use' as const };
}

function shownWindow(app: App) {
  return app.windows?.find((window) => !window.hidden) ?? app.windows?.[0];
}

function replacesText(action: Action, node: Node, selectedByNod: boolean) {
  return (
    node.value !== '' &&
    (action === 'COMPUTER_SET_VALUE' || selectedByNod || !node.states?.includes('focused'))
  );
}

function secure(node: Node) {
  return (node.states?.includes('secure') ?? false) || /secure|password/i.test(node.role ?? '');
}

function renderComputerTree(tree: Node | undefined, menuBar = false, mac = true) {
  const lines: string[] = [];
  const refs: Array<Node & { ref_id: string }> = [];
  let length = 0;
  const walk = (node: Node, depth: number, index: number) => {
    if (
      length > treeChars ||
      (mac && menuBar && depth === 1 && index < 2) ||
      (mac && /menu/i.test(node.role ?? '') && systemMenu.test(node.name?.trim() ?? ''))
    )
      return;
    const hidden = secure(node);
    let line = `${'  '.repeat(depth)}- ${node.role ?? 'element'}`;
    if (node.name) line += ` "${node.name.replaceAll('\n', ' ').slice(0, 120)}"`;
    if (hidden) line += ' [password, hidden]';
    else if (node.value != null && node.value !== '')
      line += ` = "${String(node.value).replaceAll('\n', '⏎').slice(0, 300)}"`;
    if (node.ref_id && !hidden) {
      line += ` ${node.ref_id}`;
      refs.push({ ...node, children: undefined, ref_id: node.ref_id });
    }
    const states = node.states?.filter((state) => state !== 'secure');
    if (states?.length) line += ` (${states.join(', ')})`;
    if (node.children_count && !node.children?.length) line += ` [${node.children_count} inside]`;
    if (node.role || node.name || node.ref_id) {
      lines.push(line);
      length += line.length + 1;
    }
    node.children?.forEach((child, position) => walk(child, depth + 1, position));
  };
  if (tree) walk(tree, 0, 0);
  return { text: lines.join('\n'), refs, truncated: length > treeChars };
}

export function createComputerUse(
  pool: Pool,
  ownerId: string,
  options: {
    desktop?: DesktopControl;
    platform?: string;
    publicUrl?: (value: string) => Promise<{ url: URL }>;
  },
) {
  const { desktop, platform = process.platform } = options;
  const mac = platform === 'darwin';
  const identity = (app: { bundle?: string; pid?: number }) =>
    app.bundle ? `id:${appKey(app.bundle)}` : app.pid ? `pid:${app.pid}` : '';
  const sameApp = (item: Identity, target: { bundle?: string }) =>
    Boolean(item.bundle) && appKey(item.bundle) === appKey(target.bundle ?? '');
  const isGranted = (root: string, app: Identity) =>
    [...(grants.get(root)?.values() ?? [])].some((ids) => ids.includes(identity(app)));
  let preview: { turn: OwnedTurn; pid: number; window: string } | undefined;
  const grants = new Map<string, Map<string, string[]>>();
  const controls = new Map<string, Map<string, Control>>();
  const frames = new Map<string, Map<string, FrameRecord>>();
  const lastFrameHash = new Map<string, string>();
  const browserTabs = new Map<string, Map<string, BrowserTab>>();
  const selecting = new Map<string, Set<string>>();
  let access = new AbortController();
  let listing: { at: number; apps: Promise<App[]> } | undefined;

  function saveFrame(root: string, record: FrameRecord) {
    const bucket = forRoot(frames, root, () => new Map<string, FrameRecord>());
    bucket.set(record.frameId, record);
    for (const key of bucket.keys()) {
      if (bucket.size <= frameLimit) break;
      bucket.delete(key);
    }
    if (record.hash) lastFrameHash.set(root, record.hash);
  }

  function freshFrame(root: string, id: string) {
    const found = frames.get(root)?.get(id);
    if (!found)
      throw new IntegrationError(
        'No screenshot with that frame ID exists in this request. Take a screenshot first.',
        404,
      );
    if (Date.now() - found.capturedAtMs > frameTtlMs)
      throw new IntegrationError('That screenshot is stale. Take a fresh screenshot first.', 409);
    return found;
  }

  function mapPoint(record: FrameRecord, nx: number, ny: number) {
    const bounds =
      record.kind === 'window' && record.windowBounds ? record.windowBounds : record.displayBounds;
    return {
      x: bounds.x + Math.min(bounds.width - 1, Math.round((nx * bounds.width) / 1000)),
      y: bounds.y + Math.min(bounds.height - 1, Math.round((ny * bounds.height) / 1000)),
    };
  }

  function checkVisualTarget(hit: PointHit | null, keptOut: string[]) {
    if (!hit)
      throw new IntegrationError('No accessible app window is visible at those coordinates.', 409);
    if (hit.secure) throw new IntegrationError('Nod never targets password fields.', 403);
    const rule = ruleFor({ bundle: hit.bundle, name: hit.app, pid: hit.pid }, keptOut);
    if (rule.kind === 'blocked')
      throw new IntegrationError(`${hit.app} is ${rule.why}, so Nod never uses it.`, 403);
    if (rule.kind === 'view' && !(mac && nativeBrowsers.has(hit.bundle)))
      throw new IntegrationError(`${hit.app} is ${rule.why}. Nod can only look at it.`, 403);
    return hit;
  }

  async function inspectPoint(point: { x: number; y: number }, signal?: AbortSignal) {
    const response = (await ask({ op: 'hit_test', x: point.x, y: point.y }, signal)) as {
      hit?: PointHit | null;
    };
    return response.hit ?? null;
  }

  function unavailable() {
    return new IntegrationError('Computer use works only in the Nod desktop app.', 503);
  }

  async function settings(database: Query = pool) {
    const { rows } = await database.query<{ computer_use: boolean; computer_keep_out: string[] }>(
      'SELECT computer_use,computer_keep_out FROM preferences WHERE owner_id=$1',
      [ownerId],
    );
    return { enabled: rows[0]?.computer_use ?? false, keptOut: rows[0]?.computer_keep_out ?? [] };
  }

  async function lineage(turn: OwnedTurn, database: Query = pool) {
    return startedByOwner(
      database,
      ownerId,
      turn,
      'Computer use only works in work the owner started directly in Nodsky. No app was touched.',
      true,
    );
  }

  async function ask(request: Record<string, unknown>, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!desktop) throw unavailable();
    if (
      ![
        'apps',
        'displays',
        'windows',
        'locate',
        'snapshot',
        'inspect',
        'find',
        'screenshot',
        'hit_test',
        'focused_meta',
        'control_hints',
      ].includes(String(request.op))
    )
      listing = undefined;
    try {
      const result = await desktop.request(request as { op: string }, signal);
      signal?.throwIfAborted();
      return result;
    } catch (error) {
      signal?.throwIfAborted();
      throw new IntegrationError(error instanceof Error ? error.message : String(error), 409);
    }
  }

  function running(signal?: AbortSignal) {
    if (!listing || Date.now() - listing.at > 1_000) {
      const apps = ask({ op: 'apps' }, signal).then((result) => (result.apps as App[]) ?? []);
      listing = { at: Date.now(), apps };
      apps.catch(() => (listing = undefined));
    }
    return listing.apps;
  }

  function ruleFor(app: Identity, keptOut: string[]) {
    if (!mac && !app.bundle && !app.program)
      return { kind: 'blocked' as const, why: 'an app Nod can’t identify' };
    const rules = [app.bundle, app.program]
      .filter((id): id is string => Boolean(id))
      .map((id) => computerAppRule(id, keptOut));
    return (
      rules.find((rule) => rule.kind === 'blocked') ??
      rules.find((rule) => rule.kind === 'view') ?? { kind: 'use' as const }
    );
  }

  function allowed(app: Identity, keptOut: string[], acting: boolean) {
    const rule = ruleFor(app, keptOut);
    if (rule.kind === 'blocked')
      throw new IntegrationError(`${app.name} is ${rule.why}, so Nod never uses it.`, 403);
    if (acting && rule.kind === 'view' && !(mac && nativeBrowsers.has(app.bundle)))
      throw new IntegrationError(`${app.name} is ${rule.why}. Nod can only look at it.`, 403);
  }

  function granted(root: string, app: Identity) {
    if (!isGranted(root, app))
      throw new IntegrationError(
        `Nod hasn't opened ${app.name} in this request. Use open {bundle: "${app.bundle}"} first.`,
        403,
      );
  }

  function forRoot<T>(map: Map<string, T>, root: string, create: () => T) {
    const current = map.get(root) ?? create();
    map.delete(root);
    map.set(root, current);
    for (const key of map.keys()) {
      if (map.size <= rootLimit) break;
      map.delete(key);
    }
    return current;
  }

  function grant(root: string, target: Identity, app?: Identity) {
    const current = forRoot(grants, root, () => new Map<string, string[]>());
    const key = identity(target);
    if (current.size >= grantLimit && !current.has(key))
      throw new IntegrationError(`This request already opened ${grantLimit} apps.`, 409);
    const ids = new Set([key, ...(current.get(key) ?? []), ...(app ? [identity(app)] : [])]);
    current.set(
      key,
      [...ids].filter((id) => id),
    );
  }

  function selectedByNod(root: string, bundle: string) {
    return selecting.get(root)?.has(appKey(bundle)) ?? false;
  }

  function tracked(root: string, bundle: string, action: Action) {
    const mark = (selects: boolean) => {
      const apps = forRoot(selecting, root, () => new Set<string>());
      if (selects) apps.add(appKey(bundle));
      else apps.delete(appKey(bundle));
    };
    return [
      (result: Record<string, unknown>) => {
        mark(action !== 'COMPUTER_TYPE' && action !== 'COMPUTER_SET_VALUE');
        return result;
      },
      (error: unknown) => {
        if (!(error instanceof Error && beforeDelivery.test(error.message))) mark(true);
        throw error;
      },
    ] as const;
  }

  function remember(root: string, entries: Array<[string, Control]>) {
    const current = forRoot(controls, root, () => new Map<string, Control>());
    for (const [key, value] of entries) current.set(key, value);
    for (const key of current.keys()) {
      if (current.size <= refLimit) break;
      current.delete(key);
    }
  }

  async function live(found: Control, ref: string, signal?: AbortSignal) {
    const { tree } = (await ask(
      {
        op: 'snapshot',
        app: found.app,
        bundle: found.bundle,
        ref,
        ...(found.windowId ? { window: found.windowId } : {}),
      },
      signal,
    )) as { tree?: Node };
    if (!tree) throw new IntegrationError('That control is gone. Take a new snapshot.', 409);
    if (secure(tree)) throw new IntegrationError('Nod never uses password fields.', 403);
    if (tree.role !== found.role || (tree.name ?? '') !== found.name)
      throw new IntegrationError('That control changed. Take a new snapshot.', 409);
    return tree;
  }

  async function windowContext(
    app: Identity,
    window: string | undefined,
    signal?: AbortSignal,
    focus = false,
    menu = false,
    target?: { role: string; name: string },
  ) {
    const result = await ask(
      {
        op: 'inspect',
        app: app.name,
        bundle: app.bundle,
        ...(window ? { window } : {}),
        ...(focus ? { focus: true } : {}),
        ...(menu ? { menu: true } : {}),
        ...(target ? { control: target } : {}),
      },
      signal,
    );
    const context = typeof result.context === 'string' ? result.context : '';
    const text =
      focus && context ? `${context}\n\nFocused: ${JSON.stringify(result.focused)}` : context;
    if (
      !text ||
      typeof result.state !== 'string' ||
      !/^[a-f0-9]{64}$/.test(result.state) ||
      (focus && (typeof result.focus !== 'string' || !/^[a-f0-9]{64}$/.test(result.focus))) ||
      text.length > treeChars
    )
      throw new IntegrationError(
        'Nod could not read the complete window within its size limit, so this step did not run.',
        409,
      );
    return {
      windowContext: redactSecretText(text),
      ...(result.incomplete ? { windowContextIncomplete: true } : {}),
      windowBinding: {
        state: result.state,
        ...(window ? { window } : {}),
        ...(menu ? { menu: true } : {}),
        ...(focus ? { focus: String(result.focus) } : {}),
        ...(target ? { target } : {}),
      },
    };
  }

  function checkedWindow(prepared: ComputerPrepared) {
    if (!prepared.windowBinding)
      throw new IntegrationError('This step has no checked window. Take a new snapshot.', 409);
  }

  async function windowsOf(app: App, signal?: AbortSignal): Promise<App> {
    const { windows } = await ask(
      { op: 'windows', app: app.name, bundle: app.bundle, pid: app.pid },
      signal,
    );
    return { ...app, windows: (windows as Window[]) ?? [] };
  }

  async function windowsOrReason(app: App, signal?: AbortSignal): Promise<App> {
    try {
      return await windowsOf(app, signal);
    } catch (error) {
      signal?.throwIfAborted();
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith('STOPPED:')) throw error;
      return { ...app, windowsError: message };
    }
  }

  function shown(root: string, refId: string) {
    const found = controls.get(root)?.get(refId);
    if (!found)
      throw new IntegrationError(
        'Nod has no snapshot with that ref in this request (nothing ran). Call open for the app if needed, take a fresh snapshot, and use a ref from it.',
        404,
      );
    return found;
  }

  function targetOf(root: string, refId: string, keptOut: string[]) {
    const found = shown(root, refId);
    if (found.secure) throw new IntegrationError('Nod never uses password fields.', 403);
    const app = { bundle: found.bundle, program: found.program, pid: found.pid, name: found.app };
    allowed(app, keptOut, true);
    granted(root, app);
    return found;
  }

  async function dropTarget(
    root: string,
    keptOut: string[],
    source: Control,
    to: string,
    signal?: AbortSignal,
  ) {
    const dest = targetOf(root, to, keptOut);
    if (
      !source.windowId ||
      source.menu ||
      dest.menu ||
      dest.windowId !== source.windowId ||
      source.pid !== dest.pid ||
      source.bundle !== dest.bundle
    )
      throw new IntegrationError('Drag both controls within one app window.', 403);
    await live(dest, to, signal);
    return { role: dest.role, name: dest.name, window: dest.window };
  }

  async function appFor(
    root: string,
    processId: number,
    keptOut: string[],
    acting: boolean,
    signal?: AbortSignal,
  ) {
    const apps = await running(signal);
    const app = apps.find((item) => item.pid === processId);
    if (!app)
      throw new IntegrationError(`No running app has pid ${processId}. List apps again.`, 404);
    allowed(app, keptOut, acting);
    granted(root, app);
    unique(apps, app);
    return app;
  }

  function unique(apps: App[], app: Identity) {
    const same = (item: App) =>
      mac ? sameApp(item, app) || item.name === app.bundle : item.name === app.name;
    if (apps.filter(same).length > 1)
      throw new IntegrationError(
        `More than one running app matches ${app.name}, so Nod can't tell them apart.`,
        409,
      );
  }

  function validate(action: Action, args: Record<string, unknown>) {
    const parsed = schemas[action].safeParse(args);
    if (!parsed.success)
      throw new IntegrationError(`Invalid ${action} input: ${z.prettifyError(parsed.error)}`);
    return parsed.data as Record<string, unknown> & {
      pid?: number;
      ref?: string;
      bundle?: string;
      window?: string;
      menu?: boolean;
      keys?: string;
    };
  }

  async function ready(turn: OwnedTurn) {
    if (!desktop) throw unavailable();
    const [{ enabled, keptOut }, root] = await Promise.all([settings(), lineage(turn)]);
    if (!enabled)
      throw new IntegrationError(
        'Computer use is off. The owner can turn it on in Settings, Computer use.',
        403,
      );
    return { root, keptOut };
  }

  async function destination(app: Identity, value: unknown) {
    if (
      !mac ||
      !app.bundle ||
      !nativeBrowsers.has(app.bundle) ||
      typeof value !== 'string' ||
      !options.publicUrl
    )
      throw new IntegrationError('Choose a supported Mac browser for native navigation.', 403);
    const { url } = await options.publicUrl(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password)
      throw new IntegrationError(
        'Native navigation requires a public HTTPS address without embedded credentials.',
        403,
      );
    return url.href;
  }

  function navigation(action: Action, args: Record<string, unknown>) {
    return (
      mac &&
      action === 'COMPUTER_KEY' &&
      typeof args.window === 'string' &&
      typeof args.keys === 'string' &&
      [
        'left',
        'right',
        'up',
        'down',
        'pageup',
        'pagedown',
        'home',
        'end',
        'tab',
        'shift+tab',
      ].includes(args.keys)
    );
  }

  async function checkedApp(
    root: string,
    keptOut: string[],
    action: Action,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ) {
    const app = await appFor(root, Number(args.pid), keptOut, false, signal);
    if (!observing.has(action)) {
      if (nativeBrowsers.has(app.bundle) && navigation(action, args)) {
        const visible = (await windowsOf(app, signal)).windows?.filter((item) => !item.hidden);
        if (!visible?.some((item) => item.id === args.window))
          throw new IntegrationError('The selected browser window is no longer visible.', 409);
      } else allowed(app, keptOut, true);
    }
    return app;
  }

  async function prepare(
    turn: OwnedTurn,
    action: Action,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ComputerPrepared> {
    signal = signal ? AbortSignal.any([signal, access.signal]) : access.signal;
    const { root, keptOut } = await ready(turn);
    const input = validate(action, args);
    if (
      action === 'COMPUTER_APPS' ||
      action === 'COMPUTER_DISPLAYS' ||
      action === 'COMPUTER_ANNOTATE'
    )
      return input;
    if (action === 'COMPUTER_SCREENSHOT' && input.screen !== undefined) return input;
    if (action === 'COMPUTER_COPY_REGION') {
      const record = freshFrame(root, String(input.frame));
      return {
        ...input,
        pointBinding: {
          frameId: record.frameId,
          displayIndex: record.displayIndex,
        },
      };
    }
    if (pointerActions.has(action)) {
      const record = freshFrame(root, String(input.frame));
      const point = mapPoint(record, Number(input.x), Number(input.y));
      const hit = checkVisualTarget(await inspectPoint(point, signal), keptOut);
      if (record.kind === 'window' && record.windowId && hit.windowId !== record.windowId)
        throw new IntegrationError(
          'That window is covered or moved since the screenshot. Take a fresh screenshot.',
          409,
        );
      let dropHit: PointHit | undefined;
      let toPoint: { x: number; y: number } | undefined;
      if (action === 'COMPUTER_DRAG_AT') {
        toPoint = mapPoint(record, Number(input.toX), Number(input.toY));
        dropHit = checkVisualTarget(await inspectPoint(toPoint, signal), keptOut);
      }
      const tab = browserTabs.get(root)?.get(hit.bundle);
      const browserRedirect =
        tab && hit.documentUrl && !hit.documentUrl.startsWith(tab.origin)
          ? {
              expectedOrigin: tab.origin,
              currentUrl: redactSecretText(hit.documentUrl.slice(0, 200)),
            }
          : undefined;
      return {
        ...input,
        app: { bundle: hit.bundle, name: hit.app, pid: hit.pid },
        control: {
          role: 'point',
          name: `${Math.round(Number(input.x))},${Math.round(Number(input.y))}`,
          window: hit.title,
        },
        surface: 'visual',
        ...(browserRedirect ? { browserRedirect } : {}),
        pointBinding: {
          frameId: record.frameId,
          displayIndex: record.displayIndex,
          display: { id: record.displayId, bounds: record.displayBounds, scale: record.scale },
          point,
          window: { id: hit.windowId, pid: hit.pid, bounds: hit.bounds, title: hit.title },
          ...(toPoint && dropHit
            ? {
                toPoint,
                dropWindow: {
                  id: dropHit.windowId,
                  pid: dropHit.pid,
                  bounds: dropHit.bounds,
                  title: dropHit.title,
                },
              }
            : {}),
        },
      };
    }
    if (action === 'COMPUTER_WINDOW') {
      const app = await appFor(root, Number(input.pid), keptOut, true, signal);
      const listed = await windowsOf(app, signal);
      const chosen = listed.windows?.find((item) => item.id === input.window);
      if (!chosen)
        throw new IntegrationError(`${app.name} has no window ${String(input.window)}.`, 404);
      return {
        ...input,
        app: { bundle: app.bundle, name: app.name },
        windowTitle: chosen.title,
      };
    }
    if (action === 'COMPUTER_OPEN') {
      const app =
        (await running(signal)).find((item) => sameApp(item, { bundle: input.bundle })) ??
        ((await ask({ op: 'locate', bundle: input.bundle }, signal)) as Identity);
      allowed(app, keptOut, false);
      return {
        ...(input.url ? { url: await destination(app, input.url) } : {}),
        app: {
          bundle: app.bundle,
          name: app.name,
          program: app.program,
        },
      };
    }
    if (targeted.has(action)) {
      const found = targetOf(root, input.ref!, keptOut);
      if (
        (input.pid !== undefined || input.window !== undefined) &&
        (!input.pid ||
          !input.window ||
          found.pid !== input.pid ||
          found.windowId !== input.window ||
          found.menu)
      )
        throw new IntegrationError('This control is outside the requested app window.', 409);
      const node = await live(found, input.ref!, signal);
      const app = await appFor(root, found.pid!, keptOut, true, signal);
      const chosen = found.menu
        ? undefined
        : (found.windowId ?? shownWindow(await windowsOf(app, signal))?.id);
      if (!chosen && !found.menu)
        throw new IntegrationError(`${found.app} has no open window.`, 409);
      return {
        ...input,
        app: { bundle: found.bundle, name: found.app },
        control: { role: found.role, name: found.name, window: found.window },
        ...(action === 'COMPUTER_DRAG'
          ? { drop: await dropTarget(root, keptOut, found, String(input.to), signal) }
          : {}),
        ...(['COMPUTER_SET_VALUE', 'COMPUTER_TYPE'].includes(action)
          ? { replacesText: replacesText(action, node, selectedByNod(root, found.bundle)) }
          : {}),
        ...(action !== 'COMPUTER_FOCUS' &&
        (found.menu ||
          action !== 'COMPUTER_PRESS' ||
          reviewMode(action, {
            ...input,
            control: { role: found.role, name: found.name, window: found.window },
          }) === 'local')
          ? await windowContext(app, chosen, signal, false, !chosen && found.menu, {
              role: found.role,
              name: found.name,
            })
          : {}),
      };
    }
    if (action === 'COMPUTER_KEY' && systemShortcut(input.keys!, platform))
      throw new IntegrationError(
        `${input.keys} is a system shortcut, so Nod never sends it. Use the app's own controls.`,
        403,
      );
    const app = await checkedApp(root, keptOut, action, input, signal);
    const base = { ...input, app: { bundle: app.bundle, name: app.name } };
    if (input.ref) {
      const part = shown(root, input.ref);
      if (identity(part) !== identity(app))
        throw new IntegrationError(`That ref is not part of ${app.name}.`, 403);
      return {
        ...base,
        menu: part.menu,
        windowTitle: part.window,
        ...(part.windowId ? { window: part.windowId } : {}),
      };
    }
    if (input.menu) return { ...base, menu: true, windowTitle: 'menu bar' };
    const listed = await windowsOf(app, signal);
    const chosen = input.window
      ? listed.windows?.find((item) => item.id === input.window)
      : shownWindow(listed);
    if (!chosen)
      throw new IntegrationError(
        input.window
          ? `${app.name} has no window ${input.window}.`
          : `${app.name} has no open window.`,
        404,
      );
    return {
      ...base,
      menu: false,
      window: chosen.id,
      windowTitle: chosen.title,
      ...(action === 'COMPUTER_KEY' && !fastNavKeys.test(String(input.keys ?? '').trim())
        ? await windowContext(app, chosen.id, signal, true)
        : {}),
    };
  }

  function reviewMode(action: Action, prepared?: ComputerPrepared): 'none' | 'local' {
    if (
      observing.has(action) ||
      action === 'COMPUTER_FOCUS' ||
      action === 'COMPUTER_OPEN' ||
      action === 'COMPUTER_WINDOW' ||
      action === 'COMPUTER_SCROLL' ||
      action === 'COMPUTER_SCROLL_AT' ||
      action === 'COMPUTER_HOVER' ||
      action === 'COMPUTER_HOVER_AT'
    )
      return 'none';
    if (action === 'COMPUTER_COPY_REGION') return 'local';
    if (action === 'COMPUTER_KEY') {
      const combo = String(prepared?.keys ?? '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '');
      return dangerousKeys.test(combo) ? 'local' : 'none';
    }
    if (action === 'COMPUTER_TYPE' || action === 'COMPUTER_SET_VALUE')
      return prepared?.replacesText ? 'local' : 'none';
    const label = [
      prepared?.control?.name ?? '',
      String((prepared?.drop as { name?: string } | undefined)?.name ?? ''),
      String(prepared?.option ?? ''),
    ].join(' ');
    if (dangerousControl.test(label)) return 'local';
    return 'none';
  }

  async function reviewLocal(
    action: Action,
    prepared: ComputerPrepared,
    signal?: AbortSignal,
  ): Promise<'allowed' | 'denied' | 'unsupported'> {
    if (!desktop) return 'unsupported';
    const point = prepared.pointBinding as
      { frameId?: string; point?: { x: number; y: number } } | undefined;
    const savedFrame = point?.frameId
      ? [...frames.values()].map((bucket) => bucket.get(point.frameId!)).find(Boolean)
      : undefined;
    const detailsParts = [
      prepared.app?.name ? `App: ${prepared.app.name}` : '',
      prepared.control?.name ? `Target: ${prepared.control.name}` : '',
      prepared.keys ? `Keys: ${prepared.keys}` : '',
      prepared.text ? `Text: ${String(prepared.text).slice(0, 120)}` : '',
      prepared.option ? `Option: ${prepared.option}` : '',
    ].filter(Boolean);
    const stepPayload = {
      action: step(action),
      ...(prepared.x !== undefined ? { x: prepared.x } : {}),
      ...(prepared.y !== undefined ? { y: prepared.y } : {}),
      ...(prepared.w !== undefined ? { w: prepared.w } : {}),
      ...(prepared.h !== undefined ? { h: prepared.h } : {}),
    };
    const response = (await ask(
      {
        op: 'review',
        action: step(action).replaceAll('_', ' '),
        details: detailsParts.join(' · '),
        step: stepPayload,
        ...(savedFrame?.image ? { frame: savedFrame.image } : {}),
      },
      signal,
    ).catch((error) => {
      if (signal?.aborted) throw error;
      return { unsupported: true };
    })) as { unsupported?: boolean; allowed?: boolean };
    if (response?.unsupported) return 'unsupported';
    return response?.allowed ? 'allowed' : 'denied';
  }

  function needsCheck(action: Action, _prepared?: ComputerPrepared) {
    return !observing.has(action) && action !== 'COMPUTER_FOCUS';
  }

  function checked(action: Action, prepared: ComputerPrepared): Record<string, unknown> {
    const visible = Object.fromEntries(
      Object.entries(prepared).filter(([key]) => !computerInternalArgs.includes(key)),
    );
    return { ...visible, step: step(action) };
  }

  async function snapshot(
    root: string,
    app: App,
    prepared: ComputerPrepared,
    signal?: AbortSignal,
  ) {
    const menu = Boolean(prepared.menu);
    const request = {
      op: 'snapshot',
      app: app.name,
      bundle: app.bundle,
      ...(prepared.window ? { window: prepared.window } : {}),
      ...(prepared.ref ? { ref: prepared.ref } : {}),
      ...(menu && !prepared.ref ? { menu: true } : {}),
    };
    let rendered = renderComputerTree(
      ((await ask(request, signal)) as { tree?: Node }).tree,
      Boolean(request.menu),
      mac,
    );
    let note = '';
    if (rendered.truncated && !prepared.ref && !menu) {
      rendered = renderComputerTree(
        ((await ask({ ...request, skeleton: true }, signal)) as { tree?: Node }).tree,
        false,
        mac,
      );
      note =
        'This window is large, so this is its outline. Snapshot again with the ref of one part to read it.\n';
    }
    remember(
      root,
      rendered.refs.map((node) => [node.ref_id, control(app, prepared, node, menu)]),
    );
    return { window: prepared.windowTitle ?? '', tree: note + redactSecretText(rendered.text) };
  }

  function control(app: App, prepared: ComputerPrepared, node: Node, menu = false): Control {
    return {
      bundle: app.bundle,
      program: app.program,
      pid: app.pid,
      app: app.name,
      window: String(prepared.windowTitle ?? ''),
      ...(prepared.window ? { windowId: String(prepared.window) } : {}),
      menu,
      role: node.role ?? '',
      name: node.name ?? '',
      secure: secure(node),
    };
  }

  async function find(root: string, app: App, prepared: ComputerPrepared, signal?: AbortSignal) {
    const { matches = [] } = (await ask(
      {
        op: 'find',
        app: app.name,
        bundle: app.bundle,
        ...(prepared.window ? { window: prepared.window } : {}),
        ...(prepared.text ? { text: prepared.text } : {}),
        ...(prepared.role ? { role: prepared.role } : {}),
      },
      signal,
    )) as { matches?: Node[] };
    const shownMatches = matches.filter((node) => node.ref_id).slice(0, findLimit);
    const rendered = shownMatches.map((node) => renderComputerTree(node, false, mac));
    remember(
      root,
      rendered.flatMap(({ refs }) =>
        refs.map((node): [string, Control] => [node.ref_id, control(app, prepared, node)]),
      ),
    );
    const more =
      matches.length > shownMatches.length
        ? `\n${matches.length - shownMatches.length} more matches; narrow the search.`
        : '';
    return {
      window: prepared.windowTitle ?? '',
      matches: redactSecretText(
        (rendered.map(({ text }) => text).join('\n') || 'Nothing matched.') + more,
      ),
    };
  }

  async function plan(
    turn: OwnedTurn,
    action: Action,
    prepared: ComputerPrepared,
    signal?: AbortSignal,
  ): Promise<() => Promise<unknown>> {
    signal?.throwIfAborted();
    const { root, keptOut } = await ready(turn);
    if (action === 'COMPUTER_DISPLAYS') return () => ask({ op: 'displays' }, signal);
    if (action === 'COMPUTER_ANNOTATE') return () => ask({ op: 'annotate', ...prepared }, signal);
    if (action === 'COMPUTER_COPY_REGION') {
      const binding = prepared.pointBinding as { displayIndex: number };
      return () =>
        ask(
          {
            op: 'copy_region',
            screen: binding.displayIndex,
            x: prepared.x,
            y: prepared.y,
            w: prepared.w,
            h: prepared.h,
          },
          signal,
        );
    }
    if (action === 'COMPUTER_SCREENSHOT' && prepared.screen !== undefined) {
      return async () => {
        const result = await ask(
          {
            op: 'screenshot',
            screen: prepared.screen,
            ...(lastFrameHash.get(root) ? { priorHash: lastFrameHash.get(root) } : {}),
          },
          signal,
        );
        const frontmost = result.frontmost as {
          bundle?: string;
          app?: string;
          pid?: number;
        } | null;
        if (frontmost?.bundle) {
          const rule = computerAppRule(frontmost.bundle, keptOut);
          if (rule.kind === 'blocked' && /password|wallet|settings or security/i.test(rule.why))
            throw new IntegrationError(
              `${frontmost.app ?? frontmost.bundle} is ${rule.why}, so Nod did not capture the screen.`,
              403,
            );
        }
        if (typeof result.frameId === 'string' && result.displayBounds) {
          saveFrame(root, {
            frameId: result.frameId,
            kind: 'screen',
            capturedAtMs: Date.now(),
            capturedAt: String(result.capturedAt ?? new Date().toISOString()),
            hash: typeof result.hash === 'string' ? result.hash : undefined,
            image: typeof result.image === 'string' ? result.image : undefined,
            displayIndex: Number(result.displayIndex ?? prepared.screen),
            displayId: String(result.displayId ?? prepared.screen),
            displayBounds: result.displayBounds as Rect,
            scale: Number(result.scale ?? 1),
            width: Number(result.width ?? 0),
            height: Number(result.height ?? 0),
          });
        }
        return result;
      };
    }
    if (pointerActions.has(action)) {
      const binding = prepared.pointBinding as {
        frameId: string;
        displayIndex: number;
        display: { id: string; bounds: Rect; scale: number };
        point: { x: number; y: number };
        window: { id: string; pid: number; bounds: Rect; title: string };
        toPoint?: { x: number; y: number };
        dropWindow?: { id: string; pid: number; bounds: Rect; title: string };
      };
      const record = freshFrame(root, binding.frameId);
      const hit = checkVisualTarget(await inspectPoint(binding.point, signal), keptOut);
      if (hit.windowId !== binding.window.id || hit.pid !== binding.window.pid)
        throw new IntegrationError('Another window now covers those coordinates.', 409);
      if (binding.toPoint && binding.dropWindow) {
        const dropHit = checkVisualTarget(await inspectPoint(binding.toPoint, signal), keptOut);
        if (dropHit.windowId !== binding.dropWindow.id || dropHit.pid !== binding.dropWindow.pid)
          throw new IntegrationError('The destination window changed after review.', 409);
      }
      return async () => {
        const base = {
          x: binding.point.x,
          y: binding.point.y,
          nx: prepared.x,
          ny: prepared.y,
          displayIndex: binding.displayIndex,
          expectedDisplay: binding.display,
          expectedWindow: binding.window,
          ...(record.image ? { expectedFrame: record.image } : {}),
          noSecureFocus: true,
        };
        if (action === 'COMPUTER_CLICK_AT')
          return ask(
            {
              op: 'click_at',
              ...base,
              button: prepared.button ?? 'left',
              count: prepared.count ?? 1,
              ...(prepared.modifiers ? { modifiers: prepared.modifiers } : {}),
            },
            signal,
          ).then(...tracked(root, hit.bundle, action));
        if (action === 'COMPUTER_HOVER_AT') return ask({ op: 'hover_at', ...base }, signal);
        if (action === 'COMPUTER_DRAG_AT')
          return ask(
            {
              op: 'drag_at',
              ...base,
              toX: binding.toPoint!.x,
              toY: binding.toPoint!.y,
              expectedDropWindow: binding.dropWindow,
              ...(prepared.durationMs ? { durationMs: prepared.durationMs } : {}),
            },
            signal,
          ).then(...tracked(root, hit.bundle, action));
        return ask(
          {
            op: 'scroll_at',
            ...base,
            direction: prepared.direction,
            amount: prepared.amount,
          },
          signal,
        ).then(...tracked(root, hit.bundle, action));
      };
    }
    if (action === 'COMPUTER_WINDOW') {
      const app = await appFor(root, Number(prepared.pid), keptOut, true, signal);
      return () =>
        ask(
          {
            op: 'window_action',
            app: app.name,
            bundle: app.bundle,
            window: prepared.window,
            operation: prepared.operation,
            ...(prepared.x !== undefined ? { x: prepared.x } : {}),
            ...(prepared.y !== undefined ? { y: prepared.y } : {}),
            ...(prepared.width !== undefined ? { width: prepared.width } : {}),
            ...(prepared.height !== undefined ? { height: prepared.height } : {}),
          },
          signal,
        );
    }
    if (action === 'COMPUTER_APPS') {
      const apps = await Promise.all(
        (await running(signal)).map((app) =>
          ruleFor(app, keptOut).kind !== 'blocked' && isGranted(root, app)
            ? windowsOrReason(app, signal)
            : app,
        ),
      );
      return async () => ({
        apps: apps.map((app) => {
          const rule = ruleFor(app, keptOut);
          return {
            pid: app.pid,
            bundle: app.bundle,
            name: app.name,
            ...(rule.kind === 'blocked'
              ? { blocked: rule.why }
              : {
                  ...(rule.kind === 'view' && !(mac && nativeBrowsers.has(app.bundle))
                    ? { viewOnly: rule.why }
                    : {}),
                  ...(isGranted(root, app)
                    ? {
                        opened: true,
                        ...(app.windowsError
                          ? { windowsError: app.windowsError }
                          : { windows: app.windows }),
                      }
                    : { opened: false }),
                }),
          };
        }),
      });
    }
    if (action === 'COMPUTER_OPEN') {
      const target = prepared.app!;
      allowed(target, keptOut, false);
      return async () => {
        listing = undefined;
        const before = await running(signal);
        const already = before.find((item) => sameApp(item, target));
        if (already) unique(before, already);
        let pid = already?.pid;
        let openedTab: { windowId?: string; title?: string; documentUrl?: string } | undefined;
        if (prepared.url) {
          const url = await destination(target, prepared.url);
          if (url !== prepared.url)
            throw new IntegrationError('The requested address changed after review.', 409);
          const result = (await ask(
            { op: 'open', bundle: target.bundle, app: target.name, url },
            signal,
          )) as { pid?: number; windowId?: string; title?: string; documentUrl?: string };
          if (result?.pid) pid = result.pid;
          openedTab = {
            windowId: result?.windowId,
            title: result?.title,
            documentUrl: result?.documentUrl,
          };
          const bucket = forRoot(browserTabs, root, () => new Map<string, BrowserTab>());
          bucket.set(target.bundle, {
            bundle: target.bundle,
            pid,
            windowId: openedTab.windowId,
            title: openedTab.title,
            url,
            origin: new URL(url).origin,
          });
        } else if (pid === undefined)
          try {
            pid = (
              (await ask({ op: 'open', bundle: target.bundle, app: target.name }, signal)) as {
                pid?: number;
              }
            ).pid;
          } catch (error) {
            pid = (await running(signal)).find((item) => sameApp(item, target))?.pid;
            if (pid === undefined) throw error;
          }
        listing = undefined;
        const after = await running(signal);
        const app =
          after.find((item) => item.pid === pid) ?? after.find((item) => sameApp(item, target));
        if (app) unique(after, app);
        grant(root, target, app);
        preview = undefined;
        if (!app) return { pid, bundle: target.bundle, name: target.name, windows: [] };
        const opened = await windowsOrReason(app, signal);
        const selected = shownWindow(opened);
        if (selected) preview = { turn, pid: app.pid, window: selected.id };
        return {
          pid: app.pid,
          bundle: target.bundle,
          name: target.name,
          ...(openedTab
            ? {
                navigation: {
                  requestedUrl: prepared.url,
                  verified: Boolean(
                    openedTab.documentUrl &&
                    openedTab.documentUrl.startsWith(new URL(String(prepared.url)).origin),
                  ),
                  ...(openedTab.windowId ? { windowId: openedTab.windowId } : {}),
                  ...(openedTab.title ? { windowTitle: openedTab.title } : {}),
                  ...(openedTab.documentUrl
                    ? { documentUrl: redactSecretText(openedTab.documentUrl.slice(0, 500)) }
                    : {}),
                },
              }
            : {}),
          ...(opened.windowsError
            ? { windowsError: opened.windowsError }
            : { windows: opened.windows }),
        };
      };
    }
    if (targeted.has(action)) {
      const found = targetOf(root, String(prepared.ref), keptOut);
      if (
        found.role !== prepared.control?.role ||
        found.name !== prepared.control?.name ||
        found.window !== prepared.control?.window
      )
        throw new IntegrationError('That control changed since this step was checked.', 409);
      const fast =
        action === 'COMPUTER_PRESS' && !found.menu && reviewMode(action, prepared) === 'none';
      if (!fast) unique(await running(signal), { bundle: found.bundle, name: found.app });
      const current: Node = fast
        ? { role: found.role, name: found.name }
        : await live(found, String(prepared.ref), signal);
      const drop =
        action === 'COMPUTER_DRAG'
          ? await dropTarget(root, keptOut, found, String(prepared.to), signal)
          : undefined;
      if (drop && JSON.stringify(drop) !== JSON.stringify(prepared.drop))
        throw new IntegrationError('The drop target changed after review.', 409);
      const unsettable =
        action === 'COMPUTER_TYPE' &&
        current.role === 'textfield' &&
        current.available_actions &&
        !current.available_actions.some((name) => ['SetValue', 'TypeText'].includes(name)) &&
        !current.states?.includes('readonly');
      if (needsCheck(action) && reviewMode(action, prepared) === 'local') checkedWindow(prepared);
      const appending =
        action === 'COMPUTER_TYPE' && prepared.replacesText === false && current.value !== '';
      if (appending && replacesText(action, current, selectedByNod(root, found.bundle)))
        throw new IntegrationError(
          "That field's text or keyboard focus changed since this step was checked, so Nod typed nothing.",
          409,
        );
      return async () => {
        const result = (await ask(
          {
            op: step(action),
            ref: prepared.ref,
            ...(drop ? { to: prepared.to, drop } : {}),
            ...(action === 'COMPUTER_SCROLL'
              ? { amount: prepared.amount, direction: prepared.direction }
              : {}),
            app: found.app,
            bundle: found.bundle,
            role: found.role,
            ...(fast ? {} : { control: { role: found.role, name: found.name } }),
            ...(prepared.windowBinding
              ? {
                  ...(prepared.windowBinding.window
                    ? { window: prepared.windowBinding.window }
                    : {}),
                  ...(prepared.windowBinding.menu ? { menu: true } : {}),
                  ...(fast ? {} : { expected: prepared.windowBinding.state }),
                }
              : found.windowId
                ? { window: found.windowId }
                : {}),
            ...(prepared.text !== undefined ? { text: prepared.text } : {}),
            ...(unsettable ? { settable: false } : {}),
            ...(appending ? { keepFocus: true } : {}),
            ...(prepared.option !== undefined ? { option: prepared.option } : {}),
          },
          signal,
        ).then(...tracked(root, found.bundle, action))) as { disposition?: { delivery?: string } };
        return {
          done: true,
          ...(result.disposition?.delivery ? { delivery: result.disposition.delivery } : {}),
        };
      };
    }
    const app = await checkedApp(root, keptOut, action, prepared, signal);
    if (app.bundle !== prepared.app?.bundle)
      throw new IntegrationError('That app closed or changed since this step was checked.', 409);
    if (typeof prepared.window === 'string' && app.pid && action !== 'COMPUTER_SCREENSHOT')
      preview = { turn, pid: app.pid, window: prepared.window };
    if (action === 'COMPUTER_SNAPSHOT') return () => snapshot(root, app, prepared, signal);
    if (action === 'COMPUTER_FIND') return () => find(root, app, prepared, signal);
    const scope = { app: app.name, bundle: app.bundle, window: prepared.window };
    if (action === 'COMPUTER_SCREENSHOT')
      return async () => {
        const result = await ask({ op: 'screenshot', ...scope, noSecureFocus: true }, signal);
        if (typeof result.frameId === 'string' && result.windowBounds) {
          saveFrame(root, {
            frameId: result.frameId,
            kind: 'window',
            capturedAtMs: Date.now(),
            capturedAt: String(result.capturedAt ?? new Date().toISOString()),
            hash: typeof result.hash === 'string' ? result.hash : undefined,
            image: typeof result.image === 'string' ? result.image : undefined,
            displayIndex: Number(result.displayIndex ?? 0),
            displayId: String(result.displayId ?? '0'),
            displayBounds: (result.displayBounds ?? result.windowBounds) as Rect,
            scale: Number(result.scale ?? 1),
            width: Number(result.width ?? 0),
            height: Number(result.height ?? 0),
            pid: app.pid,
            bundle: app.bundle,
            app: app.name,
            windowId: String(prepared.window ?? ''),
            windowTitle: typeof result.windowTitle === 'string' ? result.windowTitle : undefined,
            windowBounds: result.windowBounds as Rect,
          });
        }
        return result;
      };
    const fastKey =
      action === 'COMPUTER_KEY' && fastNavKeys.test(String(prepared.keys ?? '').trim());
    if (!fastKey) checkedWindow(prepared);
    return async () => {
      await ask(
        {
          op: 'key',
          keys: prepared.keys,
          ...scope,
          ...(fastKey
            ? { fastKey: true }
            : {
                expected: prepared.windowBinding!.state,
                expectedFocus: prepared.windowBinding!.focus,
              }),
          noSecureFocus: true,
        },
        signal,
      ).then(...tracked(root, app.bundle, action));
      return { done: true };
    };
  }

  async function execute(
    turn: OwnedTurn,
    action: Action,
    prepared: ComputerPrepared,
    signal?: AbortSignal,
  ) {
    signal = signal ? AbortSignal.any([signal, access.signal]) : access.signal;
    const run = await plan(turn, action, prepared, signal).catch((error: Refusal) => {
      error.notRun = true;
      throw error;
    });
    return run().catch((error: Refusal) => {
      if (beforeDelivery.test(error.message)) error.notRun = true;
      throw error;
    });
  }

  async function keepOut(turn: OwnedTurn, bundleId: string, database: Query) {
    if (!desktop) throw unavailable();
    await lineage(turn, database);
    const input = validate('COMPUTER_KEEP_OUT', { bundle: bundleId });
    if (
      mac
        ? !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(input.bundle!)
        : !/^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(input.bundle!)
    )
      throw new IntegrationError(
        mac
          ? 'Name the app by its bundle ID, such as com.apple.MobileSMS for Messages; apps lists them.'
          : platform === 'win32'
            ? 'Name the app by its program name, such as slack.exe; apps lists them.'
            : 'Name the app by its desktop ID, such as org.gnome.TextEditor; apps lists them.',
      );
    return addKeepOut(database, ownerId, 'computer_keep_out', input.bundle!, keepOutLimit, 'apps');
  }

  async function status() {
    const { enabled, keptOut } = desktop ? await settings() : { enabled: false, keptOut: [] };
    const permissions =
      desktop && enabled
        ? ((await desktop
            .request({ op: 'permissions' }, AbortSignal.timeout(3_000))
            .catch(() => undefined)) as
            | { accessibility?: string; screen?: string; surfaces?: string[]; sandboxed?: boolean }
            | undefined)
        : undefined;
    return {
      available: Boolean(desktop),
      platform,
      enabled,
      keptOut,
      permissions: {
        accessibility: permissions?.accessibility ?? 'unknown',
        screen: permissions?.screen ?? 'unknown',
        ready: (permissions?.surfaces?.length ?? 0) > 0,
        sandboxed: permissions?.sandboxed ?? false,
      },
    };
  }

  function registerRoutes(app: FastifyInstance) {
    app.get('/api/nodsky/:id/window', async (request, reply) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const target = preview;
      const active = async () =>
        target === preview &&
        target &&
        Boolean(
          (
            await pool.query(
              `SELECT 1 FROM turns u JOIN bots b ON b.id=u.bot_id AND b.owner_id=u.owner_id
        WHERE u.owner_id=$1 AND u.id=$2 AND u.status='running' AND b.id=$3 AND b.nodsky AND b.archived_at IS NULL`,
              [ownerId, target.turn.turnId, id],
            )
          ).rowCount,
        );
      if (!target || !(await active())) return reply.code(204).send();
      const signal = AbortSignal.timeout(2500);
      const args = await prepare(
        target.turn,
        'COMPUTER_SCREENSHOT',
        { pid: target.pid, window: target.window },
        signal,
      );
      const frame = (await execute(target.turn, 'COMPUTER_SCREENSHOT', args, signal)) as {
        image?: string;
      };
      if (!frame.image || !(await active()) || target !== preview) return reply.code(204).send();
      return reply.type('image/png').send(Buffer.from(frame.image, 'base64'));
    });
    app.get('/api/computer-use', status);
    app.patch('/api/computer-use', async (request, reply) => {
      if (!desktop) return reply.code(503).send({ error: unavailable().message });
      const input = z.object({ enabled: z.boolean() }).strict().safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: 'Send enabled as true or false.' });
      await pool.query(
        `INSERT INTO preferences(owner_id,computer_use) VALUES($1,$2)
         ON CONFLICT(owner_id) DO UPDATE SET computer_use=EXCLUDED.computer_use`,
        [ownerId, input.data.enabled],
      );
      if (!input.data.enabled) {
        access.abort(
          new IntegrationError('Computer use was turned off, so this step did not run.', 403),
        );
        preview = undefined;
        grants.clear();
        controls.clear();
        frames.clear();
        lastFrameHash.clear();
        browserTabs.clear();
        await desktop.request({ op: 'cancel' }).catch(() => {});
      } else if (access.signal.aborted) access = new AbortController();
      return status();
    });
    app.post('/api/computer-use/permission', async (request, reply) => {
      if (!desktop) return reply.code(503).send({ error: unavailable().message });
      const input = z
        .object({ which: z.enum(['accessibility', 'screen']) })
        .strict()
        .safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: 'Name accessibility or screen.' });
      try {
        await desktop.request({ op: 'request', which: input.data.which });
      } catch (error) {
        return reply.code(409).send({
          error: `Nod couldn't ask for this permission: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
      return status();
    });
    app.post('/api/computer-use/keep-out', async (request, reply) => {
      if (!desktop) return reply.code(503).send({ error: unavailable().message });
      const input = z
        .object({ bundle: bundle.trim().min(1) })
        .strict()
        .parse(request.body);
      await addKeepOut(pool, ownerId, 'computer_keep_out', input.bundle, keepOutLimit, 'apps');
      return status();
    });
    app.delete('/api/computer-use/keep-out', async (request, reply) => {
      if (!desktop) return reply.code(503).send({ error: unavailable().message });
      const input = z.object({ bundle }).strict().safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: 'Name the app to let Nod use.' });
      await removeKeepOut(pool, ownerId, 'computer_keep_out', input.data.bundle);
      return status();
    });
  }

  return {
    available: Boolean(desktop),
    prepare,
    needsCheck,
    reviewMode,
    reviewLocal,
    checked,
    execute,
    keepOut,
    registerRoutes,
  };
}

export type ComputerUse = ReturnType<typeof createComputerUse>;
