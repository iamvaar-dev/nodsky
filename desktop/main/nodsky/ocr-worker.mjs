import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);

function contrastMask({ data, width, height }) {
  const stride = width + 1;
  const sum = new Uint32Array(stride * (height + 1));
  const gray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const offset = index * 4;
      gray[index] = (data[offset] + data[offset + 1] * 6 + data[offset + 2] * 3) / 10;
      row += gray[index];
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row;
    }
  }
  const radius = 16;
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(height, y + radius);
    const a = top * stride;
    const b = bottom * stride;
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - radius);
      const right = Math.min(width, x + radius);
      const mean =
        (sum[b + right] - sum[b + left] - sum[a + right] + sum[a + left]) /
        ((right - left) * (bottom - top));
      const index = y * width + x;
      const ink = gray[index] > 194 && gray[index] > mean + 33 && mean < 165;
      data.fill(ink ? 0 : 255, index * 4, index * 4 + 3);
    }
  }
}

async function locateWords() {
  const { createOCREngine, supportsFastBuild } = await import(require.resolve('tesseract-wasm'));
  const wasmFile = supportsFastBuild() ? 'tesseract-core.wasm' : 'tesseract-core-fallback.wasm';
  const wasmDir = dirname(require.resolve('tesseract-wasm'));
  const engine = await createOCREngine({
    wasmBinary: readFileSync(join(wasmDir, wasmFile)),
  });
  try {
    engine.loadModel(
      gunzipSync(
        readFileSync(require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')),
      ),
    );
    engine.setVariable('tessedit_pageseg_mode', '11');
    contrastMask(workerData);
    engine.loadImage(workerData);
    return engine.getTextBoxes('word');
  } finally {
    engine.destroy();
  }
}

if (parentPort) {
  locateWords().then(
    (words) => parentPort.postMessage(words),
    () => parentPort.postMessage([]),
  );
}
