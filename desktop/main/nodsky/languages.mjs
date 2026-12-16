import { readFileSync } from 'node:fs';

const phrases = JSON.parse(readFileSync(new URL('./phrases.json', import.meta.url), 'utf8'));

const supportedCodes = new Set(
  `af am ar as az ba be bg bn bo br bs ca cs cy da de el en es et eu fa fi fr gl
   gu ha haw he hi hr ht hu hy id is it ja jw ka kk km kn ko la lb ln lo lt lv
   mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru sa sd si sk sl
   sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi yi yo zh fo
   ab ace ak ast awa az-Arab bal ban bem bho bm brx ckb co cv
   doi dyo dv dz ee eo ff fil fon fy ga gd gom gsw hil hmn ig ilo jv kab kam kg
   ki kok kr ks ku ky lg lu lua luo mai mni mos nd nds new nso ny om or os pcm
   raj rn rw sat sc scn se sg ss st syr ti tn ts ug ve wal wo xh yue za zgh zu
   zh-Hans zh-Hant pt-BR pt-PT sr-Latn pa-Arab nb`.split(/\s+/),
);
for (const code of ['tl', 'jw', 'no']) supportedCodes.delete(code);

const writingSystems = {
  'zh-Hans': 'Simplified Chinese',
  'zh-Hant': 'Traditional Chinese',
  'sr-Latn': 'Serbian (Latin)',
  'pa-Arab': 'Punjabi (Shahmukhi)',
  'az-Arab': 'Azerbaijani (Arabic script)',
};

const englishNames = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' });
const displayName = (code) => writingSystems[code] || englishNames.of(code) || code;

export function languageCode(value) {
  return supportedCodes.has(value) ? value : 'auto';
}

export function languageInstructions(value) {
  const id = languageCode(value);
  const rule =
    id === 'auto'
      ? 'Reply in the language of the latest request, regardless of the screen language.'
      : `Expect requests in ${displayName(id)} and reply in ${displayName(id)}.`;
  return (
    rule +
    ' Honor explicit language requests. Preserve literal text, names and UI labels. Keep tool names, parameters, app IDs and shortcut keys unchanged.'
  );
}

function phraseId(id) {
  if (Object.hasOwn(phrases, id)) return id;
  if (id === 'zh-Hans') return 'zh';
  if (id === 'pt-PT') return 'pt';
  return undefined;
}

function shortcutLanguage(id) {
  return id === 'zh-Hant' ? 'zh' : phraseId(id);
}

function normalizePhrase(text) {
  return String(text ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replaceAll('’', "'")
    .replace(/[\u064B-\u0652\u0640]/gu, '')
    .replace(/\s+/gu, ' ')
    .trimEnd()
    .replace(/[。.!！?？؟۔।።]+$/u, '')
    .trim();
}

const phraseIndex = new Map();
for (const [code, row] of Object.entries(phrases)) {
  for (const command of ['up', 'down', 'calculator', 'browser']) {
    for (const text of [row[command]].flat()) {
      const key = normalizePhrase(text);
      const prior = phraseIndex.get(key);
      if (prior && prior.command !== command) throw new Error(`Conflicting shortcut: ${text}`);
      if (!prior) phraseIndex.set(key, { command, languages: new Set() });
      phraseIndex.get(key).languages.add(shortcutLanguage(code));
    }
  }
}

export function quickCommand(text, language = 'auto') {
  const hit = phraseIndex.get(normalizePhrase(text));
  if (!hit) return undefined;
  const id = languageCode(language);
  if (id !== 'auto' && !hit.languages.has(shortcutLanguage(id)) && !hit.languages.has('en'))
    return undefined;
  if (hit.command === 'up' || hit.command === 'down')
    return { action: 'scroll', dy: hit.command === 'up' ? -600 : 600 };
  return { action: 'open', text: hit.command };
}

let catalogCache;
export function languageCatalog() {
  catalogCache ??= [...supportedCodes]
    .map((id) => {
      const row = phrases[phraseId(id)];
      return {
        id,
        label: displayName(id),
        native: new Intl.DisplayNames(id, { type: 'language', fallback: 'none' }).of(id),
        examples:
          row && [row.down, row.up, row.calculator, row.browser].map((item) => [item].flat()[0]),
        status: row && { working: row.working, done: row.done },
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'en'));
  return catalogCache;
}
