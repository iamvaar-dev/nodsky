import { createHash, randomUUID } from 'node:crypto';

export function pngSize(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null;
  if (
    buffer[0] !== 0x89 ||
    buffer[1] !== 0x50 ||
    buffer[2] !== 0x4e ||
    buffer[3] !== 0x47 ||
    buffer.toString('ascii', 12, 16) !== 'IHDR'
  )
    return null;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height) return null;
  return { width, height };
}

export function imageHash(input) {
  if (typeof input === 'string') {
    if (
      !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(input) ||
      (input.length - input.indexOf(',') - 1) % 4
    )
      return undefined;
    return createHash('sha256').update(input).digest('hex');
  }
  if (Buffer.isBuffer(input) && input.length)
    return createHash('sha256').update(input).digest('hex');
  return undefined;
}

export function parseDataUrl(url) {
  if (typeof url !== 'string') return null;
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if (!match || match[2].length % 4) return null;
  return { mimeType: match[1], data: match[2], buffer: Buffer.from(match[2], 'base64') };
}

export function toDataUrl(image, mimeType = 'image/png') {
  if (typeof image !== 'string' || !image) return '';
  if (image.startsWith('data:image/')) return image;
  return `data:${mimeType};base64,${image}`;
}

export function createFrameCache({ ttlMs = 180 } = {}) {
  let cached = null;
  return {
    put(entry, now = performance.now()) {
      cached = entry ? { entry, at: now } : null;
    },
    take(now = performance.now()) {
      const current = cached;
      cached = null;
      return current && now - current.at < ttlMs ? current.entry : null;
    },
    clear() {
      cached = null;
    },
  };
}

export function buildFrameRecord({
  kind,
  image,
  mimeType = 'image/png',
  width,
  height,
  displayIndex = 0,
  displayId = '0',
  displayBounds,
  scale = 1,
  pid,
  bundle,
  app,
  windowId,
  windowTitle,
  windowBounds,
  frontmost,
  windows,
  priorHash,
  capturedAt = new Date().toISOString(),
}) {
  const dataUrl = toDataUrl(image, mimeType);
  const rawBase64 = dataUrl.startsWith('data:') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : image;
  const hash = imageHash(dataUrl);
  const unchanged = Boolean(priorHash && hash && priorHash === hash);
  return {
    frameId: `f-${randomUUID().replaceAll('-', '').slice(0, 16)}`,
    kind,
    image: rawBase64,
    mimeType,
    dataUrl,
    hash,
    unchanged,
    width,
    height,
    displayIndex,
    displayId: String(displayId),
    displayBounds,
    scale,
    capturedAt,
    ...(pid !== undefined ? { pid } : {}),
    ...(bundle ? { bundle } : {}),
    ...(app ? { app } : {}),
    ...(windowId ? { windowId } : {}),
    ...(windowTitle !== undefined ? { windowTitle } : {}),
    ...(windowBounds ? { windowBounds } : {}),
    ...(frontmost ? { frontmost } : {}),
    ...(Array.isArray(windows) ? { windows } : {}),
  };
}

export function normalizedToScreenPoint(bounds, x, y, scale = 1000) {
  if (
    !bounds ||
    !(bounds.width > 0 && bounds.height > 0) ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < 0 ||
    y < 0 ||
    x > scale ||
    y > scale
  )
    throw new Error('INVALID: Coordinates are outside the captured frame bounds.');
  const minX = Math.floor(bounds.x);
  const maxX = Math.max(minX, Math.ceil(bounds.x + bounds.width) - 1);
  const minY = Math.floor(bounds.y);
  const maxY = Math.max(minY, Math.ceil(bounds.y + bounds.height) - 1);
  return {
    x: Math.max(minX, Math.min(maxX, Math.round(bounds.x + (x * bounds.width) / scale))),
    y: Math.max(minY, Math.min(maxY, Math.round(bounds.y + (y * bounds.height) / scale))),
  };
}

export function pointInBounds(point, bounds) {
  return Boolean(
    bounds &&
    point.x >= bounds.x &&
    point.y >= bounds.y &&
    point.x < bounds.x + bounds.width &&
    point.y < bounds.y + bounds.height,
  );
}

export function cropLiveView(image, display, { x, y, w, h }) {
  if (
    ![x, y, w, h].every(Number.isFinite) ||
    x < 0 ||
    y < 0 ||
    w <= 0 ||
    h <= 0 ||
    x + w > 1000 ||
    y + h > 1000
  )
    throw new Error('INVALID: Selection must fit inside the screen.');
  const size = image.getSize();
  const left = Math.max(0, Math.min(size.width - 1, Math.floor((size.width * x) / 1000)));
  const top = Math.max(0, Math.min(size.height - 1, Math.floor((size.height * y) / 1000)));
  const right = Math.max(left + 1, Math.min(size.width, Math.ceil((size.width * (x + w)) / 1000)));
  const bottom = Math.max(
    top + 1,
    Math.min(size.height, Math.ceil((size.height * (y + h)) / 1000)),
  );
  const width = right - left;
  const height = bottom - top;
  const bounds = {
    x: display.x + (left * display.width) / size.width,
    y: display.y + (top * display.height) / size.height,
    width: (width * display.width) / size.width,
    height: (height * display.height) / size.height,
  };
  if (bounds.width < 8 || bounds.height < 8)
    throw new Error('INVALID: Select a larger area around the handle.');
  const crop = image.crop({ x: left, y: top, width, height });
  const scaled = crop.resize(
    width >= height ? { width: 1200, quality: 'best' } : { height: 1200, quality: 'best' },
  );
  return { bounds, image: scaled.toJPEG(94).toString('base64') };
}

export function computeChangedRect(prev, next, cols = 64, rows = 36, threshold = 24) {
  if (!prev || !next || prev.length !== next.length || prev.length !== cols * rows * 4) return null;
  let minX = cols;
  let minY = rows;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const idx = (y * cols + x) * 4;
      const diff =
        Math.abs(prev[idx] - next[idx]) +
        Math.abs(prev[idx + 1] - next[idx + 1]) +
        Math.abs(prev[idx + 2] - next[idx + 2]);
      if (diff > threshold) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return {
    x: Math.floor((minX * 1000) / cols),
    y: Math.floor((minY * 1000) / rows),
    w: Math.max(1, Math.ceil(((maxX - minX + 1) * 1000) / cols)),
    h: Math.max(1, Math.ceil(((maxY - minY + 1) * 1000) / rows)),
  };
}
