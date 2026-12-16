export const eligiblePrograms = {
  calendar: { name: 'Calendar', bundle: 'com.apple.iCal', win: 'outlookcal:' },
  mail: { name: 'Mail', bundle: 'com.apple.mail', win: 'mailto:' },
  calculator: { name: 'Calculator', bundle: 'com.apple.calculator', win: 'calc.exe' },
  notes: { name: 'Notes', bundle: 'com.apple.Notes', win: 'notepad.exe' },
  browser: { name: 'Safari', bundle: 'com.apple.Safari', win: 'https://www.google.com' },
  music: { name: 'Music', bundle: 'com.apple.Music', win: 'spotify:' },
  camera: { name: 'Photo Booth', bundle: 'com.apple.PhotoBooth', win: 'microsoft.windows.camera:' },
  spotify: { name: 'Spotify', bundle: 'com.spotify.client', win: 'spotify:' },
  chrome: { name: 'Google Chrome', bundle: 'com.google.Chrome', win: 'chrome.exe' },
  vlc: { name: 'VLC', bundle: 'org.videolan.vlc', win: 'vlc.exe' },
  slack: { name: 'Slack', bundle: 'com.tinyspeck.slackmacgap', win: 'slack:' },
  textedit: { name: 'TextEdit', bundle: 'com.apple.TextEdit', win: 'notepad.exe' },
  notepad: { name: 'TextEdit', bundle: 'com.apple.TextEdit', win: 'notepad.exe' },
  settings: {
    name: 'System Settings',
    bundle: 'com.apple.systempreferences',
    win: 'ms-settings:',
  },
};

const aliases = {
  safari: 'browser',
  'web browser': 'browser',
  'default browser': 'browser',
  'google chrome': 'chrome',
  'photo booth': 'camera',
  'apple music': 'music',
  'system settings': 'settings',
  'system preferences': 'settings',
};

export function resolveProgramAlias(text) {
  const name = String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\.app$/, '');
  return Object.hasOwn(aliases, name) ? aliases[name] : name;
}

const blockedBundlePatterns = [
  /^(dev\.nod\.desktop(\..+)?|com\.github\.electron|io\.n8n\.nod|nod)$/,
  /^(com\.apple\.terminal|com\.googlecode\.iterm2|dev\.warp\.warp.*|com\.mitchellh\.ghostty|net\.kovidgoyal\.kitty|(io|org)\.alacritty|co\.zeit\.hyper|com\.github\.wez\.wezterm|org\.wezfurlong\.wezterm|com\.raphaelamorim\.rio|org\.tabby)$/,
  /^(com\.apple\.scripteditor2|com\.apple\.automator|com\.apple\.shortcuts|com\.raycast\.macos|com\.runningwithcrayons\.alfred|com\.docker\.docker)$/,
  /^(com\.apple\.keychainaccess|com\.apple\.activitymonitor|com\.apple\.diskutility|com\.apple\.securityagent|com\.apple\.migrateassistant|com\.apple\.installer|com\.apple\.loginwindow)$/,
  /^com\.apple\.finder$/,
  /(^com\.apple\.passwords$)|1password|onepassword|bitwarden|dashlane|lastpass|keepass|nordpass|enpass|proton\.pass|keeper/,
  /ledger\.live|exodus|electrum|trezor|metamask|phantom|wallet/,
];

const codeEditorPatterns = [
  /^(com\.microsoft\.vscode.*|com\.visualstudio\.code.*|com\.todesktop\..*|com\.exafunction\..*|dev\.zed\..*|com\.jetbrains\..*|com\.apple\.dt\.xcode|com\.stablyai\.orca)$/,
];

const localSystemShortcuts = new Set([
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

const localModAliases = {
  command: 'cmd',
  primary: 'cmd',
  meta: 'cmd',
  super: 'cmd',
  win: 'cmd',
  control: 'ctrl',
  ctl: 'ctrl',
  option: 'opt',
  alt: 'opt',
  escape: 'esc',
  del: 'delete',
};

const dangerousControlPattern =
  /\b(delete|remove|erase|trash|empty trash|discard|reset|wipe|clear all|format|uninstall|destroy|purge|send|submit|publish|post|reply|forward|buy|purchase|pay|checkout|order|place order|transfer|withdraw|donate|subscribe|unsubscribe|cancel plan|cancel subscription|close account|sign out|log out|quit|force quit|shut down|restart|overwrite|replace all|share|invite|export|approve|grant|allow|authorize|confirm|revoke|decline|reject|terminate|kill)\b/i;

const dangerousKeyPattern =
  /^(?:(?:cmd|primary|ctrl)\+(?:q|backspace|delete|enter|return|shift\+backspace|shift\+delete|opt\+backspace|alt\+backspace)|shift\+delete)$/i;

export function normalizeLocalShortcut(keys) {
  return String(keys ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .split('+')
    .filter(Boolean)
    .map((part) => localModAliases[part] ?? part)
    .join('+');
}

export function isBlockedLocalBundle(bundle, keptOut = [], { allowEditor = false } = {}) {
  const id = String(bundle ?? '')
    .trim()
    .toLowerCase();
  if (!id) return false;
  if (keptOut.some((entry) => String(entry).trim().toLowerCase() === id)) return true;
  if (blockedBundlePatterns.some((pattern) => pattern.test(id))) return true;
  if (!allowEditor && codeEditorPatterns.some((pattern) => pattern.test(id))) return true;
  return false;
}

export function isSystemShortcutLocal(keys, platform = process.platform) {
  const parts = normalizeLocalShortcut(keys).split('+');
  const key = parts.pop() ?? '';
  if (platform !== 'darwin' && parts.includes('cmd')) return true;
  return [...localSystemShortcuts].some((blocked) => {
    const needed = blocked.split('+');
    return needed.at(-1) === key && needed.slice(0, -1).every((part) => parts.includes(part));
  });
}

export function isDangerousLocalKey(keys) {
  return dangerousKeyPattern.test(normalizeLocalShortcut(keys));
}

export function isDangerousLocalLabel(label) {
  return dangerousControlPattern.test(String(label ?? ''));
}

const download = String.raw`(?:(?:my|the) )?(?:most recently|most recent|recently|recent|latest|newest|last) (?:downloaded (?:picture|photo|image)|(?:picture|photo|image) (?:i downloaded|in downloads|from downloads))`;
const background = String.raw`(?:(?:my|the) )?(?:mac |desktop )?(?:wallpaper|background)`;
const applyWallpaper = new RegExp(
  `^(?:(?:make|set|use) ${download} (?:as )?${background}|set ${background} to ${download})$`,
);
const inspectWallpaper = new RegExp(`^is ${download} ${background}$`);
export function wallpaperMode(words) {
  if (typeof words !== 'string') return;
  const text = words
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^(?:(?:can|could) you )?(?:please )?/, '')
    .replace(/[.!?]+$/, '');
  if (applyWallpaper.test(text)) return 'apply';
  if (inspectWallpaper.test(text)) return 'inspect';
}
export function wallpaperMessage(mode, state) {
  if (state === 'already' || state === 'verified')
    return 'The newest image in Downloads is the wallpaper on the primary display.';
  if (mode === 'inspect' && state === 'different')
    return 'The newest image in Downloads is not the wallpaper on the primary display.';
  throw new Error('Could not verify the primary display wallpaper.');
}
