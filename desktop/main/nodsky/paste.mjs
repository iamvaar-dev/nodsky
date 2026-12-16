import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const rawFormat = (name) => `electron application/osclipboard;format="${name}"`;
export const pasteMarkerFormat = rawFormat('application/x-nodsky-paste');
const bookkeeping = new Set(['TARGETS', 'TIMESTAMP', 'MULTIPLE', 'SAVE_TARGETS'].map(rawFormat));
const defaultLimitMs = 1000;

async function readWithTimeout(read, limit) {
  const started = performance.now();
  const controller = new AbortController();
  try {
    const value = await Promise.race([
      read(),
      delay(limit, null, { signal: controller.signal }).then(() => {
        throw new Error('Clipboard timed out.');
      }),
    ]);
    if (performance.now() - started > limit) throw new Error('Clipboard timed out.');
    return value;
  } finally {
    controller.abort();
  }
}

async function saveClipboard(place, limit = defaultLimitMs) {
  const records = [];
  for (const item of await readWithTimeout(() => place.read(), limit)) {
    const types = item.types.filter((type) => !bookkeeping.has(type));
    if (!types.length) {
      if (item.types.length) throw new Error('Clipboard contents are unreadable.');
      continue;
    }
    const record = {};
    let size = 0;
    for (const type of types) {
      record[type] = await readWithTimeout(() => item.getType(type), limit);
      size += record[type].size ?? 1;
    }
    if (!size) throw new Error('Clipboard contents are unreadable.');
    records.push(record);
  }
  return records;
}

async function ownsClipboard(place, token, limit = defaultLimitMs) {
  const items = await readWithTimeout(() => place.read(), limit);
  for (const item of items) {
    if (item.types.includes(pasteMarkerFormat)) {
      return (await (await item.getType(pasteMarkerFormat)).text()) === token;
    }
  }
  return false;
}

export async function pastePreservingClipboard(
  text,
  { places, ClipboardItem, beforeSend, send, signal, limit = defaultLimitMs },
) {
  let saved;
  signal?.throwIfAborted();
  try {
    saved = [];
    for (const place of places) {
      saved.push(await saveClipboard(place, limit));
      signal?.throwIfAborted();
    }
  } catch {
    signal?.throwIfAborted();
    throw new Error(
      'Could not save your clipboard, so nothing was pasted. Copy something else and try again.',
    );
  }
  const token = randomUUID();
  let restored = true;
  try {
    for (const place of places) {
      signal?.throwIfAborted();
      await place.write([
        new ClipboardItem({
          'text/plain': text,
          [pasteMarkerFormat]: new Blob([token]),
        }),
      ]);
    }
    signal?.throwIfAborted();
    await beforeSend?.();
    signal?.throwIfAborted();
    const held = await Promise.all(
      places.map((place) => ownsClipboard(place, token, limit).catch(() => false)),
    );
    signal?.throwIfAborted();
    if (!held.every(Boolean)) throw new Error('Clipboard changed. Nothing was pasted.');
    await send();
  } finally {
    for (const [index, place] of places.entries()) {
      try {
        if (!(await ownsClipboard(place, token, limit))) continue;
        if (saved[index].length) {
          await place.write(saved[index].map((record) => new ClipboardItem(record)));
        } else {
          place.clear();
        }
      } catch {
        restored = false;
      }
    }
  }
  if (!restored) throw new Error('Could not restore your clipboard.');
}
