import { spokenNormalize } from './local-commands.mjs';
import { hitControl } from './control-map.mjs';

const words =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
for (const tens of ['twenty', 'thirty', 'forty']) {
  words.push(tens, ...words.slice(1, 10).map((one) => `${tens} ${one}`));
}

const limit = 48;
const lifetimeMs = 20_000;

export function numberCommand(input, active = false) {
  const text = spokenNormalize(input);
  if (/^show (?:the )?numbers$/.test(text)) return 'show';
  if (/^hide (?:the )?numbers$/.test(text)) return 'hide';
  const match = /^click (?:number )?(.+)$/.exec(text);
  if (!match) return active && text === 'click' ? 0 : undefined;
  const value = match[1].replaceAll('-', ' ');
  const index = /^[1-9]\d?$/.test(value) ? Number(value) : words.indexOf(value);
  if (index > 0 && index <= limit) return index;
  if (
    active ||
    /^click (?:number\b|[+\-#]?\d|(?:fifty|sixty|seventy|eighty|ninety)\b)/.test(text) ||
    words.includes(value.split(' ')[0])
  )
    return 0;
  return undefined;
}

export function layoutNumbers(items, { width, height }) {
  const points = [];
  const targets = [];
  const ordered = items.slice().sort((a, b) => a.top - b.top || a.left - b.left);
  for (const item of ordered) {
    if (hitControl(items, item.x, item.y) !== item) continue;
    const x = Math.max(18, Math.min(width - 18, Math.round((item.left * width) / 1000)));
    const y = Math.max(16, Math.min(height - 16, Math.round((item.top * height) / 1000)));
    if (points.some((point) => Math.abs(point.x - x) < 36 && Math.abs(point.y - y) < 32)) continue;
    points.push({ x, y });
    targets.push(item);
    if (targets.length === limit) break;
  }
  return { points, targets };
}

export class Numbers {
  constructor({ map, matches, size, show, hide, click, expire, release, now = () => Date.now() }) {
    Object.assign(this, { map, matches, size, show, hide, click, expire, release, now });
    this.targets = null;
    this.expires = 0;
    this.timer = null;
  }
  get active() {
    return Boolean(this.targets);
  }
  clear(keepAccess = false) {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.targets = null;
    this.hide?.();
    if (!keepAccess) this.release?.();
  }
  async run(command) {
    if (command === 'show') {
      this.clear();
      const items = await this.map();
      const { points, targets } = layoutNumbers(items, this.size());
      if (!targets.length) return 'No supported controls found in the active window.';
      this.targets = targets;
      this.expires = this.now() + lifetimeMs;
      this.timer = setTimeout(() => {
        this.clear();
        this.expire?.();
      }, lifetimeMs);
      this.timer.unref?.();
      await this.show(points);
      return `Showing ${targets.length} numbered controls. Say or type “click 1” or “hide numbers”.`;
    }
    const item =
      Number.isInteger(command) && this.now() < this.expires ? this.targets?.[command - 1] : null;
    if (!item) {
      this.clear();
      return command === 'hide' ? 'Numbers hidden.' : 'No matching number. Try “show numbers”.';
    }
    this.clear(true);
    if (!(await this.matches(item.target)))
      throw new Error('Paused · The numbered control changed. Try “show numbers” again.');
    await this.click(item, command);
    return `Clicked ${item.name} (#${command}).`;
  }
}
