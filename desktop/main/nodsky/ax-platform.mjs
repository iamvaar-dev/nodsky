import { Worker } from 'node:worker_threads';

export function createMacAxWorker() {
  let worker;
  let seq = 0;

  function close() {
    const old = worker;
    if (!old) return;
    worker = null;
    old.postMessage({ method: 'close' });
    const timeout = setTimeout(() => old.terminate(), 500);
    timeout.unref?.();
    old.once('exit', () => clearTimeout(timeout));
  }

  function invoke(method, { signal, ...target } = {}) {
    if (
      signal?.aborted ||
      (!worker && !['snapshot', 'hitTest', 'focusedMeta', 'checkField'].includes(method))
    )
      return Promise.resolve(null);
    if (!worker) {
      worker = new Worker(new URL('./ax-worker.mjs', import.meta.url), {
        env: {},
        stdout: true,
        stderr: true,
      });
      const created = worker;
      const reset = () => {
        if (created === worker) worker = null;
      };
      worker.on('error', reset).once('exit', reset);
    }
    const current = worker;
    const id = ++seq;
    const aborted = new Int32Array(new SharedArrayBuffer(4));
    return new Promise((resolve) => {
      const cleanup = () => {
        current.off('message', onMessage).off('error', abort).off('exit', abort);
        signal?.removeEventListener('abort', abort);
      };
      const onMessage = (message) => {
        if (message?.id !== id) return;
        cleanup();
        resolve(message.result ?? null);
      };
      const abort = () => {
        Atomics.store(aborted, 0, 1);
        cleanup();
        if (current === worker) close();
        resolve(null);
      };
      signal?.addEventListener('abort', abort, { once: true });
      current.on('message', onMessage).once('error', abort).once('exit', abort);
      current.postMessage({ id, method, target, aborted });
    });
  }

  return {
    close,
    snapshot: (options) => invoke('snapshot', options),
    matches: (options) => invoke('matches', options),
    press: (options) => invoke('press', options),
    hitTest: (options) => invoke('hitTest', options),
    focusedMeta: (options) => invoke('focusedMeta', options),
    checkField: (options) => invoke('checkField', options),
  };
}

export class AxAccess {
  constructor(adapter, limit) {
    this.adapter = adapter;
    this.limit = limit;
    this.pending = null;
    this.queue = Promise.resolve();
  }
  close() {
    this.pending?.abort();
    this.adapter?.close?.();
  }
  run(method, target = {}) {
    if (!this.adapter) return Promise.resolve(null);
    const execute = async () => {
      const controller = (this.pending = new AbortController());
      const { signal } = controller;
      const budget = this.limit ?? (method === 'snapshot' ? 420 : method === 'press' ? 520 : 240);
      const timer = setTimeout(() => controller.abort(), budget);
      try {
        const result = await this.adapter[method]({ ...target, signal });
        return signal.aborted ? null : result;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
        if (this.pending === controller) this.pending = null;
      }
    };
    const next = this.queue.then(execute, execute);
    this.queue = next.catch(() => null);
    return next;
  }
}

export function createAxAccess(platform = process.platform) {
  if (platform === 'darwin') return new AxAccess(createMacAxWorker());
  return new AxAccess(null);
}
