import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { liveTrace, type LiveTrace } from '../shared/nodsky-trace.ts';

type Event = LiveTrace['events'][number];
const ms = (start: number) =>
  Math.min(86400000, Math.max(0, Math.round(performance.now() - start)));

export function traceReason(message: string): LiveTrace['outcome'] {
  if (/cancelled|stopped/i.test(message)) return 'cancelled';
  if (/interrupted/i.test(message)) return 'interrupted';
  if (/timed out|timeout/i.test(message)) return 'timeout';
  if (/permission|PERM_DENIED/i.test(message)) return 'permission';
  if (/Nodsky covers|inside Nodsky window|Nodsky overlay/i.test(message)) return 'overlay';
  if (/password field/i.test(message)) return 'secure_field';
  if (/blocked or kept out|browser is kept out/i.test(message)) return 'blocked_app';
  if (/system shortcut/i.test(message)) return 'system_shortcut';
  if (/review panel unavailable/i.test(message)) return 'review_unavailable';
  if (/focus|STALE_REF/i.test(message)) return 'focus';
  if (/POLICY_DENIED|blocked|refused/i.test(message)) return 'policy';
  if (/screen capture|capture the screen/i.test(message)) return 'capture';
  if (/connection|disconnected/i.test(message)) return 'connection';
  if (/rounds|budget/i.test(message)) return 'limit';
  return 'failed';
}

export class LiveRecorder {
  private readonly started = new Date().toISOString();
  private readonly clock = performance.now();
  private events: Event[] = [];
  private finished = false;
  private truncated = false;
  private pending?: { action: NonNullable<Event['action']>; start: number };
  begin(action: NonNullable<Event['action']>) {
    this.pending = { action, start: performance.now() };
  }
  end(reason?: LiveTrace['outcome']) {
    if (!this.pending) return;
    this.add({ event: 'step', action: this.pending.action, reason }, this.pending.start);
    this.pending = undefined;
  }
  private waiting?: number;
  private focus?: number;
  round = 0;
  constructor(
    private model: LiveTrace['model'],
    private mode: LiveTrace['mode'],
    private save?: (trace: LiveTrace) => void,
  ) {}
  add(event: Omit<Event, 'atMs' | 'round'>, since?: number) {
    if (this.finished) return;
    if (this.events.length >= 512) {
      this.truncated = true;
      return;
    }
    this.events.push({
      ...event,
      atMs: ms(this.clock),
      round: this.round,
      ...(since === undefined ? {} : { durationMs: ms(since) }),
    });
  }
  sent() {
    this.waiting = performance.now();
  }
  received() {
    if (this.waiting !== undefined) {
      this.add({ event: 'model' }, this.waiting);
      this.waiting = undefined;
    }
  }
  frame(start: number, screen: Event['screen'], app?: { pid?: number; own?: boolean } | null) {
    const focus = app?.own
      ? 'nodsky'
      : !app?.pid
        ? 'unknown'
        : !this.focus
          ? 'initial'
          : this.focus === app.pid
            ? 'same'
            : 'changed';
    this.focus = app?.pid;
    this.add({ event: 'capture', screen, focus }, start);
  }
  finish(outcome: LiveTrace['outcome']) {
    if (this.finished) return;
    this.end(outcome);
    this.finished = true;
    this.save?.({
      started: this.started,
      model: this.model,
      mode: this.mode,
      durationMs: ms(this.clock),
      events: this.events,
      truncated: this.truncated,
      outcome,
    });
  }
}

export function liveHistory(dataRoot: string, ownerId: string) {
  const dir = join(dataRoot, 'nodsky-diagnostics');
  const file = join(dir, createHash('sha256').update(ownerId).digest('hex') + '.json');
  const schema = liveTrace.array().max(10);
  let queue = Promise.resolve();
  let failure: string | undefined;
  async function read() {
    try {
      const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
      const full = schema.safeParse(parsed);
      if (full.success) return full.data;
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => liveTrace.safeParse(item))
          .filter((res): res is { success: true; data: LiveTrace } => res.success)
          .map((res) => res.data)
          .slice(0, 10);
      }
      return [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error('Could not read local Nodsky history (' + code(error) + ').');
    }
  }
  function code(error: unknown) {
    const value = (error as NodeJS.ErrnoException)?.code;
    return value && ['EACCES', 'ENOSPC', 'EROFS', 'EPERM', 'EIO'].includes(value)
      ? value
      : 'invalid data or storage error';
  }
  function enqueue(job: () => Promise<void>) {
    queue = queue.then(job).then(
      () => {
        failure = undefined;
      },
      (error) => {
        failure = 'Could not update local Nodsky history (' + code(error) + ').';
      },
    );
  }
  return {
    save(trace: LiveTrace) {
      enqueue(async () => {
        const records = schema.parse([trace, ...(await read())].slice(0, 10));
        await mkdir(dir, { recursive: true, mode: 0o700 });
        const tmp = file + '.' + randomUUID();
        try {
          await writeFile(tmp, JSON.stringify(records), { mode: 0o600, flag: 'wx' });
          await rename(tmp, file);
        } finally {
          await rm(tmp, { force: true });
        }
      });
    },
    async list() {
      await queue;
      if (failure) throw new Error(failure);
      return read();
    },
    async clear() {
      enqueue(() => rm(file, { force: true }));
      await queue;
      if (failure) throw new Error(failure);
    },
  };
}
