export interface EligibleProgram {
  name: string;
  bundle: string;
  win: string;
}

export const eligiblePrograms: Record<string, EligibleProgram>;
export function resolveProgramAlias(text: string): string;
export function isBlockedLocalBundle(
  bundle: string,
  keptOut?: string[],
  options?: { allowEditor?: boolean },
): boolean;
export function isSystemShortcutLocal(keys: string, platform?: NodeJS.Platform): boolean;
export function normalizeLocalShortcut(keys: string): string;
export function isDangerousLocalKey(keys: string): boolean;
export function isDangerousLocalLabel(label: string): boolean;
export function wallpaperMode(words: unknown): 'apply' | 'inspect' | undefined;
export function wallpaperMessage(mode: 'apply' | 'inspect', state: string): string;
