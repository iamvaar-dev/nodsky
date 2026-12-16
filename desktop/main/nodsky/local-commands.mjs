import {
  eligiblePrograms,
  isBlockedLocalBundle,
  isSystemShortcutLocal,
  resolveProgramAlias,
} from '../../../src/shared/nodsky-rules.mjs';
import { quickCommand } from './languages.mjs';
import { matchShortcut } from './shortcuts.mjs';

export { eligiblePrograms, isBlockedLocalBundle, isSystemShortcutLocal, resolveProgramAlias };

const chordPattern =
  '(?:(?:primary|cmd|ctrl|alt|opt|shift|meta)\\s*\\+\\s*){0,4}(?:[a-z0-9,./=[\\]-]|space|enter|return|tab|escape|esc|backspace|delete|home|end|left|right|up|down|pageup|pagedown|f(?:[1-9]|1[0-2]))';
export const chordOnly = new RegExp(`^${chordPattern}$`, 'i');

export function spokenNormalize(input) {
  return String(input ?? '')
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^(?:hey,? )?(?:nod ?sky|open ?sky),? /, '')
    .replace(/^(?:can you |could you )/, '')
    .replace(/^please,? /, '')
    .replace(/,? please$/, '');
}

export function matchLocalCommand(input, language = 'auto', platform = process.platform) {
  const trimmed = String(input ?? '').trim();
  const literal = /^(type|label) ([\s\S]+)$/i.exec(trimmed);
  if (literal) {
    const action = literal[1].toLowerCase();
    return {
      action,
      text: literal[2],
      ...(action === 'label' ? { x: 500, y: 400 } : {}),
    };
  }
  const text = spokenNormalize(trimmed);
  const openMatch = /^open (?:(?:my|the) )?([a-z ]+?)$/.exec(text);
  if (openMatch) {
    const program = resolveProgramAlias(openMatch[1]);
    if (Object.hasOwn(eligiblePrograms, program))
      return { action: 'open', text: program, ...eligiblePrograms[program] };
  }
  const shortcut = matchShortcut(text, platform);
  if (shortcut) return shortcut;
  const pressMatch = new RegExp(`^press (${chordPattern})$`, 'i');
  const chord = pressMatch.exec(trimmed) || pressMatch.exec(text);
  if (chord) return { action: 'press', keys: chord[1] };
  if (text === 'click') return { action: 'click' };
  const record = /^record (\d+)(?: seconds?)?$/.exec(text);
  if (record) {
    const seconds = Number(record[1]);
    if (Number.isInteger(seconds) && seconds >= 1 && seconds <= 15)
      return { action: 'record', seconds };
  }
  const quick = quickCommand(trimmed, language);
  if (quick?.action === 'open' && Object.hasOwn(eligiblePrograms, quick.text))
    return { ...quick, ...eligiblePrograms[quick.text] };
  return quick;
}

export function isNonMutatingLocal(step) {
  return Boolean(step && ['label', 'box', 'line', 'scroll'].includes(step.action));
}

const safeInstantLiveKeys = new Set([
  'primary+=',
  'primary+-',
  'primary+0',
  'primary+f',
  'primary+[',
  'primary+]',
  'primary+r',
  'primary+t',
  'alt+left',
  'alt+right',
  'ctrl+r',
  'pageup',
  'pagedown',
]);

export function isSafeInstantLiveCommand(step) {
  if (!step) return false;
  if (step.action === 'scroll') return true;
  if (step.action === 'press' && typeof step.keys === 'string') {
    return safeInstantLiveKeys.has(step.keys.trim().toLowerCase());
  }
  return false;
}

export function isDirectLocalCommand(step) {
  return Boolean(
    step &&
    ['label', 'box', 'line', 'scroll', 'open', 'click', 'press', 'type'].includes(step.action),
  );
}

export class LocalCommands {
  constructor(now = () => performance.now()) {
    this.now = now;
    this.previous = null;
  }
  reset() {
    this.previous = null;
  }
  match(input, language = 'auto', platform = process.platform) {
    const previous = this.previous;
    this.reset();
    if (
      previous &&
      this.now() - previous.at < 15_000 &&
      /^(?:a little more|a bit more|scroll a little more)$/.test(spokenNormalize(input))
    )
      return { action: 'scroll', dy: previous.direction * 200 };
    return matchLocalCommand(input, language, platform);
  }
  completed(step) {
    if (step?.action === 'scroll' && step.dy)
      this.previous = { at: this.now(), direction: Math.sign(step.dy) };
  }
}
