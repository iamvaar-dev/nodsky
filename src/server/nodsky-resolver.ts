export interface AxControl {
  binding?: string;
  role: string;
  name: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  focused?: boolean;
  selected?: boolean;
  layer?: boolean;
}

const textRoles = new Set(['textfield', 'textarea', 'searchfield', 'combobox']);
const buttonRoles = new Set([
  'button',
  'popup',
  'link',
  'checkbox',
  'radio',
  'tab',
  'menuitem',
  'switch',
]);
const interactiveRoles = new Set([...textRoles, ...buttonRoles]);

const roleWords: Record<string, Set<string>> = {
  field: textRoles,
  box: textRoles,
  input: textRoles,
  textbox: textRoles,
  searchbox: textRoles,
  bar: textRoles,
  button: buttonRoles,
  link: new Set(['link']),
  checkbox: new Set(['checkbox']),
  switch: new Set(['switch', 'checkbox']),
  tab: new Set(['tab', 'radio']),
  menu: new Set(['menuitem', 'popup']),
};

const ordinals: Record<string, number> = {
  first: 1,
  '1st': 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
  fifth: 5,
  '5th': 5,
  sixth: 6,
  '6th': 6,
  seventh: 7,
  '7th': 7,
  eighth: 8,
  '8th': 8,
  ninth: 9,
  '9th': 9,
  tenth: 10,
  '10th': 10,
  last: -1,
};

const stopWords = new Set([
  'the',
  'a',
  'an',
  'on',
  'in',
  'of',
  'to',
  'at',
  'for',
  'please',
  'that',
  'this',
  'it',
  'one',
  'item',
  'element',
  'named',
  'called',
  'labeled',
  'with',
  'list',
  'page',
  'screen',
  'window',
  'click',
  'open',
  'press',
  'tap',
]);

function stemWords(text: string): string[] {
  const tokens = String(text ?? '')
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  if (!tokens) return [];
  return tokens.map((word) =>
    word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word,
  );
}

function scoreControl(
  targetWords: string[],
  wantedRoles: Set<string> | null,
  control: AxControl,
): number {
  if (control.w !== undefined && control.w <= 0) return 0;
  if (control.h !== undefined && control.h <= 0) return 0;
  const controlWords = new Set(stemWords(`${control.name} ${control.role}`));
  let score = 0;
  if (!targetWords.length) {
    score = wantedRoles ? 0.6 : 0;
  } else {
    let hits = 0;
    for (const word of targetWords) {
      if (controlWords.has(word)) {
        hits++;
        continue;
      }
      for (const candidate of controlWords) {
        if (
          word.length >= 4 &&
          candidate.length >= 4 &&
          (candidate.startsWith(word) || word.startsWith(candidate))
        ) {
          hits++;
          break;
        }
      }
    }
    score = hits / targetWords.length;
  }
  if (wantedRoles) {
    score = wantedRoles.has(control.role) ? score + 0.3 : score * 0.5;
  }
  if (!interactiveRoles.has(control.role)) score *= 0.6;
  return Math.min(score, 1);
}

export function sortReadingOrder(controls: AxControl[]): AxControl[] {
  return [...controls].sort((a, b) => {
    const rowDiff = Math.round(a.y / 8) - Math.round(b.y / 8);
    return rowDiff !== 0 ? rowDiff : a.x - b.x;
  });
}

export function matchAxControl(
  target: string,
  controls: AxControl[],
  threshold = 0.5,
): { control: AxControl; score: number; ambiguous: boolean } | null {
  if (!controls.length) return null;
  const tokens = stemWords(target);
  const ordinal = tokens.map((token) => ordinals[token]).find((value) => value !== undefined);
  let wantedRoles: Set<string> | null = null;
  for (const token of tokens) {
    const matched = roleWords[token];
    if (matched) {
      wantedRoles ??= new Set();
      for (const role of matched) wantedRoles.add(role);
    }
  }
  const content = tokens.filter(
    (token) => !stopWords.has(token) && ordinals[token] === undefined && !roleWords[token],
  );
  const scored = controls
    .map((control) => ({ control, score: scoreControl(content, wantedRoles, control) }))
    .filter((entry) => entry.score > 0);
  if (!scored.length) return null;
  const best = Math.max(...scored.map((entry) => entry.score));
  if (best < threshold) return null;
  if (ordinal === undefined) {
    const top = scored.filter((entry) => entry.score >= best - 0.05);
    top.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (Boolean(b.control.layer) !== Boolean(a.control.layer)) {
        return Number(Boolean(b.control.layer)) - Number(Boolean(a.control.layer));
      }
      return a.control.y - b.control.y;
    });
    const query = target.trim().toLowerCase();
    const exact = top.filter((entry) => entry.control.name.trim().toLowerCase() === query);
    if (exact.length === 1) {
      return { control: exact[0]!.control, score: exact[0]!.score, ambiguous: false };
    }
    return {
      control: top[0]!.control,
      score: top[0]!.score,
      ambiguous: top.length > 1,
    };
  }
  const close = scored.filter((entry) => entry.score >= best - 0.15);
  const counts = new Map<string, number>();
  for (const entry of close) {
    counts.set(entry.control.role, (counts.get(entry.control.role) ?? 0) + 1);
  }
  let dominantRole = '';
  let bestCount = -1;
  for (const [role, count] of counts) {
    if (
      count > bestCount ||
      (count === bestCount && interactiveRoles.has(role) && !interactiveRoles.has(dominantRole))
    ) {
      dominantRole = role;
      bestCount = count;
    }
  }
  const ordered = sortReadingOrder(
    close.filter((entry) => entry.control.role === dominantRole).map((entry) => entry.control),
  );
  if (!ordered.length) return null;
  const index = ordinal === -1 ? ordered.length - 1 : ordinal - 1;
  if (index < 0 || index >= ordered.length) return null;
  return { control: ordered[index]!, score: best, ambiguous: false };
}

export function extractOrdinalOnly(target: string): number | null {
  const tokens = stemWords(target);
  const found = tokens.map((token) => ordinals[token]).find((value) => value !== undefined);
  return found ?? null;
}

export function selectByOrdinalRole(target: string, controls: AxControl[]): AxControl | null {
  const ordinal = extractOrdinalOnly(target);
  if (ordinal === null || !controls.length) return null;
  const interactive = controls.filter((control) => interactiveRoles.has(control.role));
  const pool = interactive.length ? interactive : controls;
  const buttons = pool.filter((control) => control.role === 'button' || control.role === 'link');
  const ordered = sortReadingOrder(buttons.length >= 2 ? buttons : pool);
  const index = ordinal === -1 ? ordered.length - 1 : ordinal - 1;
  if (index < 0 || index >= ordered.length) return null;
  return ordered[index]!;
}
