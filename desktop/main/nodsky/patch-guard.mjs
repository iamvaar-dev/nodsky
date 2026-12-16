import { setTimeout as wait } from 'node:timers/promises';
import { toDataUrl } from './capture.mjs';

export function regionCrop(createImage, frame, step, marker) {
  const image = createImage(toDataUrl(frame));
  const { width, height } = image.getSize();
  if (!width || !height) throw new Error('Cannot check the current screen.');
  if (
    step?.action &&
    !step.action.includes('click') &&
    step.action !== 'hover_at' &&
    step.action !== 'drag_at' &&
    step.action !== 'scroll_at'
  )
    return image;
  const w = Math.min(240, width);
  const h = Math.min(108, height);
  const x = Math.min(width - w, Math.max(0, Math.round((step.x * width) / 1000 - w / 2)));
  const y = Math.min(height - h, Math.max(0, Math.round((step.y * height) / 1000 - h / 2)));
  if (marker) {
    marker.x = Math.min(width - 1, Math.round((step.x * width) / 1000)) - x;
    marker.y = Math.min(height - 1, Math.round((step.y * height) / 1000)) - y;
  }
  return image.crop({ x, y, width: w, height: h });
}

export function patchMatches(createImage, oldFrame, currentFrame, step) {
  if (!oldFrame || !currentFrame) return false;
  const oldUrl = toDataUrl(oldFrame);
  const currentUrl = toDataUrl(currentFrame);
  if (oldUrl === currentUrl) return !createImage(oldUrl).isEmpty();
  const a = regionCrop(createImage, oldUrl, step);
  const b = regionCrop(createImage, currentUrl, step);
  const sizeA = a.getSize();
  const sizeB = b.getSize();
  if (sizeA.width !== sizeB.width || sizeA.height !== sizeB.height) return false;
  const first = a.toBitmap();
  const second = b.toBitmap();
  if (!first.length || first.length !== second.length) return false;
  let different = 0;
  const limit = Math.min(320, Math.ceil((first.length / 4) * 0.003));
  for (let i = 0; i < first.length; i += 4) {
    if (
      Math.abs(first[i] - second[i]) +
        Math.abs(first[i + 1] - second[i + 1]) +
        Math.abs(first[i + 2] - second[i + 2]) >
        84 &&
      ++different > limit
    )
      return false;
  }
  return true;
}

export function actionSignature(step, targetKey) {
  const action = String(step?.action ?? '');
  if (action.includes('click') || action === 'drag_at' || action === 'hover_at')
    return JSON.stringify([
      action,
      ...(targetKey ? [targetKey] : [Math.round((step.x ?? 0) / 5), Math.round((step.y ?? 0) / 5)]),
    ]);
  if (action === 'scroll' || action === 'scroll_at')
    return JSON.stringify([action, step.direction ?? '', step.dy ?? step.amount ?? 0]);
  return JSON.stringify([action, step.text ?? step.keys ?? '']);
}

export function createActionVerifier({ readFrame, delay = wait, resampleMs = 120 }) {
  let blockedRetry = null;
  let unverified = false;
  return {
    get unverified() {
      return unverified;
    },
    reset() {
      blockedRetry = null;
      unverified = false;
    },
    checkRetry(signature) {
      if (blockedRetry && blockedRetry === signature)
        throw new Error('Paused · That action had no visible effect.');
    },
    async after(baselineFrame, signature, { hasMore = false, signal } = {}) {
      signal?.throwIfAborted();
      let frame = await readFrame();
      signal?.throwIfAborted();
      if (!frame) throw new Error('No current screen. Paused.');
      if (frame === baselineFrame) {
        await delay(resampleMs);
        signal?.throwIfAborted();
        frame = await readFrame();
        signal?.throwIfAborted();
        if (!frame) throw new Error('No current screen. Paused.');
      }
      unverified = frame === baselineFrame;
      blockedRetry = unverified ? signature : null;
      return {
        frame,
        unverified,
        message: unverified
          ? 'No visible change. Inspect the next image. Do not repeat this input or assume it worked.' +
            (hasMore ? ' Remaining actions were skipped.' : '')
          : 'The screen changed. Check the result in the new image before continuing.',
      };
    },
  };
}
