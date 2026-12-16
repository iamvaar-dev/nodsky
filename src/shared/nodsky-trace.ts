import { z } from 'zod';

export const geminiActions = [
  'observe',
  'apps',
  'open',
  'open_url',
  'window',
  'move',
  'click',
  'double_click',
  'right_click',
  'drag',
  'scroll',
  'press',
  'type',
  'label',
  'box',
  'line',
  'copy_region',
  'wait',
] as const;

const duration = z.number().int().nonnegative().max(86400000);
const reason = z.enum([
  'complete',
  'no_reply',
  'cancelled',
  'interrupted',
  'timeout',
  'permission',
  'policy',
  'overlay',
  'secure_field',
  'blocked_app',
  'system_shortcut',
  'review_unavailable',
  'validation',
  'focus',
  'connection',
  'capture',
  'repeated',
  'oscillation',
  'unchanged',
  'unverified',
  'limit',
  'failed',
]);
const entry = z
  .object({
    atMs: duration,
    round: z.number().int().min(0).max(1000),
    event: z.enum([
      'connected',
      'model',
      'call',
      'step',
      'capture',
      'controls',
      'skipped',
      'decision',
      'graph',
      'verify',
    ]),
    action: z.enum(geminiActions).optional(),
    stage: z
      .enum(['intent', 'approval', 'risk', 'target', 'done', 'replan', 'recall', 'verify'])
      .optional(),
    decision: z
      .enum(['allow', 'confirm', 'skip', 'done', 'replan', 'prep', 'ignore', 'error'])
      .optional(),
    scope: z.enum(['step', 'goal']).optional(),
    source: z
      .enum(['wallpaper', 'app', 'local', 'verifier_model', 'decision', 'unavailable'])
      .optional(),
    durationMs: duration.optional(),
    count: z.number().int().min(0).max(1000).optional(),
    reason: reason.optional(),
    screen: z.enum(['initial', 'changed', 'unchanged']).optional(),
    focus: z.enum(['unknown', 'nodsky', 'initial', 'same', 'changed']).optional(),
    controls: z.enum(['available', 'empty', 'unavailable', 'disabled', 'permission']).optional(),
  })
  .strict();
export const liveTrace = z
  .object({
    started: z.iso.datetime(),
    model: z.enum(['gemini-4-live', 'gemini-3.8-live']),
    mode: z.enum(['typed', 'voice']),
    durationMs: duration,
    outcome: reason,
    events: z.array(entry).max(512),
    truncated: z.boolean(),
  })
  .strict();
export type LiveTrace = z.infer<typeof liveTrace>;
