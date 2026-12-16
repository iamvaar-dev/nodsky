import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { matchLocalCommand, spokenNormalize } from './local-commands.mjs';
import { findLabel, hitControl } from './control-map.mjs';
import { isSystemShortcutLocal } from '../../../src/shared/nodsky-rules.mjs';

const maxWorkflowSteps = 8;

export function isWorkflow(text) {
  return /^(?:(?:run|save|delete)\s+workflow|list\s+workflows)\b/i.test(
    spokenNormalize(String(text ?? '').trim()),
  );
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Check the workflow JSON.');
  }
}

export function compileWorkflow(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > maxWorkflowSteps)
    throw new Error(`Expected 1–${maxWorkflowSteps} workflow steps.`);
  const fields = new Set();
  const steps = lines.map((line) => {
    if (typeof line !== 'string' || line.length > 5000)
      throw new Error('Expected a local command string.');
    const command = line.trim();
    if (/^wait$/i.test(command)) return { action: 'wait' };
    const target = /^(click|wait for|expect) (.+)$/i.exec(command);
    const step = target
      ? { action: target[1].toLowerCase(), text: target[2].trim() }
      : matchLocalCommand(command, 'auto');
    if (!step) throw new Error(`Unknown workflow step: ${command}`);
    const field = /^\{\{([a-z][a-z0-9_]{0,31})\}\}$/i.exec(step.text || '');
    if (field && (target || step.action === 'type')) {
      fields.add(field[1]);
      step.field = field[1];
    } else if (step.action === 'type' || /[{}]/.test(line)) {
      throw new Error('Use a separate input such as type {{query}}.');
    }
    if (step.action === 'press' && isSystemShortcutLocal(step.keys))
      throw new Error(`${step.keys} is a system shortcut.`);
    return step;
  });
  return { steps, fields: [...fields] };
}

export function bindWorkflow({ steps, fields }, argument, single) {
  const inputs = single
    ? fields.length === 1
      ? { [fields[0]]: single }
      : null
    : argument
      ? parseJson(argument)
      : {};
  if (
    !inputs ||
    Array.isArray(inputs) ||
    typeof inputs !== 'object' ||
    Object.keys(inputs).length !== fields.length ||
    fields.some(
      (key) =>
        !Object.hasOwn(inputs, key) ||
        typeof inputs[key] !== 'string' ||
        !inputs[key].trim() ||
        inputs[key].length > 5000,
    )
  )
    throw new Error(
      fields.length ? `Expected inputs · ${fields.join(', ')}` : 'This workflow takes no inputs.',
    );
  return steps.map(({ field, ...step }) => {
    if (field) step.text = inputs[field];
    if (
      ['click', 'wait for', 'expect'].includes(step.action) &&
      step.text != null &&
      (!step.text.trim() || step.text.length > 96)
    )
      throw new Error('Expected a control name up to 96 characters.');
    return step;
  });
}

function saveWorkflows(directory, file, workflows) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}`;
  try {
    writeFileSync(temp, JSON.stringify(workflows, null, 2), { mode: 0o600, flag: 'wx' });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

async function pause(ms, signal, check) {
  const until = performance.now() + ms;
  for (let left = ms; left > 0; left = until - performance.now()) {
    await delay(Math.min(left, 50), undefined, { signal });
    await check?.();
  }
}

export async function replayWorkflow(steps, { map, matches, execute, signal, check }) {
  let expectedWindow;
  const sameWindow = (items) => {
    if (expectedWindow && items.some((item) => item.target.window !== expectedWindow))
      throw new Error('The active window changed.');
  };
  for (const step of steps) {
    signal?.throwIfAborted();
    if (step.action === 'wait') {
      await pause(400, signal, check);
      continue;
    }
    const waiting = step.action === 'wait for';
    const named = step.action === 'click' && step.text;
    if (waiting || step.action === 'expect') {
      const until = performance.now() + 4000;
      for (;;) {
        const items = await map();
        signal?.throwIfAborted();
        await check?.();
        sameWindow(items);
        const item = findLabel(items, { label: step.text });
        if (item) {
          if (!(await matches(item.target))) throw new Error('The workflow target changed.');
          signal?.throwIfAborted();
          expectedWindow ??= item.target.window;
          break;
        }
        if (!waiting || performance.now() >= until)
          throw new Error(`Expected one matching control for “${step.text}”.`);
        await pause(150, signal, check);
      }
      continue;
    }
    if (named || expectedWindow) {
      const items = await map();
      signal?.throwIfAborted();
      sameWindow(items);
      if (expectedWindow && !items.length) throw new Error('The active window changed.');
      expectedWindow = undefined;
      if (named) {
        const item = findLabel(items, { label: step.text });
        if (!item || hitControl(items, item.x, item.y) !== item)
          throw new Error(`Expected one matching control for “${step.text}”.`);
        if (!(await matches(item.target))) throw new Error('The workflow target changed.');
        signal?.throwIfAborted();
        await execute({ action: 'click', x: item.x, y: item.y, item });
        continue;
      }
    }
    await execute(step);
  }
  signal?.throwIfAborted();
  return 'Workflow complete';
}

export async function runWorkflowCommand(text, options) {
  const { directory, voice = false } = options;
  const raw = String(text ?? '')
    .trim()
    .replace(/^(?:hey,? )?(?:nod ?sky|open ?sky),? /i, '');
  const line = voice ? raw.replace(/[.?!。]+$/u, '').trimEnd() : raw;
  const file = join(directory, 'workflows.json');
  const workflows = existsSync(file) ? parseJson(readFileSync(file, 'utf8')) : {};
  if (!workflows || typeof workflows !== 'object' || Array.isArray(workflows))
    throw new Error('Check the saved workflows file.');
  if (/^list\s+workflows(?:,?\s+please)?$/i.test(line))
    return Object.keys(workflows).sort().join(', ') || 'No saved workflows';
  const match =
    /^(save|delete|run)\s+workflow\s+([a-z][a-z0-9 -]*?)(?: (?:with (.+)|([[{].*)))?$/i.exec(line);
  if (!match) throw new Error('Check the workflow name and arguments.');
  const [, operation, words, single, argument] = match;
  const verb = operation.toLowerCase();
  if (voice && verb !== 'run') throw new Error('Type changes to saved workflows in the bar.');
  const name = words.trim().toLowerCase().replace(/\s+/g, '-');
  if (!/^[a-z][a-z0-9-]{0,47}$/.test(name))
    throw new Error('Use a short workflow name with letters, numbers or hyphens.');
  const exists = Object.hasOwn(workflows, name);
  if (verb === 'save') {
    if (exists) throw new Error('This workflow already exists.');
    const lines = parseJson(argument);
    const { fields } = compileWorkflow(lines);
    workflows[name] = lines;
    saveWorkflows(directory, file, workflows);
    return `Saved ${[name, ...fields].join(' · ')}`;
  }
  if (!exists) throw new Error(`Workflow “${name}” not found.`);
  if (verb === 'delete') {
    if (single || argument) throw new Error('Specify only a workflow name.');
    delete workflows[name];
    saveWorkflows(directory, file, workflows);
    return `Deleted ${name}`;
  }
  return replayWorkflow(bindWorkflow(compileWorkflow(workflows[name]), argument, single), options);
}
