import { Worker } from 'node:worker_threads';
import { toDataUrl } from './capture.mjs';
import { controlMap, findLabel, pointTarget } from './control-map.mjs';

export function matchOcrLabel(words, target, width, height) {
  const clean = (text) =>
    String(text ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const full = clean(target).replace(/^the /, '');
  const names = [full, full.replace(/ (?:button|tab|link)$/, '')];
  if (names[1].length < 2 || /[^\x00-\x7f]/.test(target)) return null;
  const matches = [];
  let line = [];
  for (const word of words ?? []) {
    const text = clean(word.text);
    if (text) line.push({ ...word, text });
    if (!(word.flags & 2)) continue;
    if (line.length > 1 && line[0].confidence < 0.65 && /^(?:ii|ll|il|li|1)$/.test(line[0].text))
      line.shift();
    if (
      names.includes(line.map((item) => item.text).join(' ')) &&
      line.every((item) => item.confidence >= 0.78)
    ) {
      const rects = line.map((item) => item.rect);
      const x = Math.round((500 * (rects[0].left + rects.at(-1).right)) / width);
      const y = Math.round(
        (500 *
          (Math.min(...rects.map((rect) => rect.top)) +
            Math.max(...rects.map((rect) => rect.bottom)))) /
          height,
      );
      if (x >= 0 && x <= 1000 && y >= 0 && y <= 1000) matches.push({ x, y });
    }
    line = [];
  }
  return matches.length === 1 ? matches[0] : null;
}

export function readFrameWords(createImage, frame, signal, timeoutMs = 700) {
  if (!frame || !createImage || signal?.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    let worker;
    let timer;
    const finish = (value = null) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      worker?.removeAllListeners('exit');
      worker?.terminate();
      resolve(value);
    };
    const cancel = () => finish(null);
    try {
      const img = createImage(toDataUrl(frame));
      const { width, height } = img.getSize();
      if (!width || !height || width * height > 4_000_000) return finish(null);
      worker = new Worker(new URL('./ocr-worker.mjs', import.meta.url), {
        workerData: { width, height, data: img.toBitmap() },
        stdout: true,
        stderr: true,
        env: {},
      });
      timer = setTimeout(cancel, timeoutMs);
      signal?.addEventListener('abort', cancel, { once: true });
      worker.once('message', (words) => finish({ words, width, height }));
      worker.once('error', cancel);
      worker.once('exit', cancel);
    } catch {
      finish(null);
    }
  });
}

export async function resolvePointTarget({
  text,
  language = 'auto',
  ax,
  bounds,
  readFrame,
  createImage,
  signal,
  showLabel,
}) {
  const target = pointTarget(text, language);
  if (!target || signal?.aborted) return null;
  if (ax && bounds) {
    const snapshot = await ax.run('snapshot');
    if (signal?.aborted) return null;
    const item = findLabel(controlMap(snapshot, bounds), target);
    if (item && (await ax.run('matches', item.target)) && !signal?.aborted) {
      const result = { action: 'label', text: target.label, x: item.x, y: item.y, source: 'ax' };
      await showLabel?.(result);
      return result;
    }
  }
  if (readFrame && createImage && !signal?.aborted) {
    const frame = await readFrame();
    if (signal?.aborted) return null;
    const ocr = await readFrameWords(createImage, frame, signal);
    const point = ocr ? matchOcrLabel(ocr.words, target.label, ocr.width, ocr.height) : null;
    if (point && !signal?.aborted) {
      const result = { action: 'label', text: target.label, ...point, source: 'ocr' };
      await showLabel?.(result);
      return result;
    }
  }
  return null;
}
