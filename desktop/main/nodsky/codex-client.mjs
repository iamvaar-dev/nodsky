import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { imageHash } from './capture.mjs';

export function findCodexBinary(env = process.env, platform = process.platform) {
  const win = platform === 'win32';
  const home = homedir();
  const folders = [
    join(home, '.local', 'bin'),
    join(home, '.codex', 'packages', 'standalone', 'current', 'bin'),
    ...(win
      ? [join(env.APPDATA || home, 'npm')]
      : [
          '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS',
          '/Applications/Codex.app/Contents/Resources',
          '/opt/homebrew/bin',
          '/usr/local/bin',
        ]),
    ...(env.PATH || '').split(delimiter),
  ];
  for (const dir of folders.filter(Boolean)) {
    const file = join(dir, win ? 'codex.exe' : 'codex');
    if (existsSync(file)) {
      const real = realpathSync(file);
      if (!real.endsWith('.js')) return [file, []];
      const node = join(dirname(file), 'node');
      return [existsSync(node) ? node : 'node', [real]];
    }
    const js = join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (win && existsSync(js)) return ['node.exe', [js]];
  }
  throw new Error('Codex CLI is not installed. Sign in with ChatGPT or install Codex CLI.');
}

export function selectCodexModels(data) {
  if (!Array.isArray(data)) return [];
  return data
    .filter(
      (entry) =>
        entry &&
        typeof entry.id === 'string' &&
        (entry.inputModalities?.includes?.('image') ||
          entry.modalities?.includes?.('image') ||
          entry.supportsImageInput === true ||
          entry.input_modalities?.includes?.('image')),
    )
    .map((entry) => ({
      id: entry.id,
      displayName: entry.displayName ?? entry.name ?? entry.id,
      tiers: Array.isArray(entry.serviceTiers ?? entry.service_tiers)
        ? (entry.serviceTiers ?? entry.service_tiers).map((tier) =>
            typeof tier === 'string' ? { id: tier, label: tier } : tier,
          )
        : [],
    }));
}

export class CodexAppServerTransport {
  constructor({ binary, env = process.env, version = '0.10.15' } = {}) {
    const [program, args] = binary ?? findCodexBinary(env);
    const cleanEnv = { ...env };
    for (const key of [
      'OPENAI_API_KEY',
      'CODEX_API_KEY',
      'OPENROUTER_API_KEY',
      'GEMINI_API_KEY',
      'AI_GATEWAY_API_KEY',
      'NODSKY_CUSTOM_API_KEY',
    ])
      delete cleanEnv[key];
    this.version = version;
    this.child = spawn(
      program,
      [
        ...args,
        'app-server',
        '--stdio',
        '-c',
        'model_provider="openai"',
        '-c',
        'web_search="disabled"',
        '-c',
        'features.shell_tool=false',
        '-c',
        'features.apps=false',
      ],
      {
        env: cleanEnv,
        cwd: tmpdir(),
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      },
    );
    this.pending = new Map();
    this.seq = 0;
    this.closed = false;
    this.child.once('error', () => this.close('Could not launch Codex CLI.'));
    this.child.once('exit', () => this.close('Codex stopped.'));
    this.child.stdin.on('error', () => this.close('Lost the connection to Codex.'));
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      if (this.closed) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.method) {
        if (msg.id != null && msg.method !== 'item/tool/call') {
          this.send({ id: msg.id, error: { code: -32601, message: 'Unsupported request' } });
          return;
        }
        this.onEvent?.(msg);
      } else this.pending.get(msg.id)?.(msg);
    });
  }
  send(message) {
    if (!this.closed) this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }
  request(method, params = {}, timeoutMs = 30_000) {
    if (this.closed) return Promise.reject(new Error('Codex disconnected.'));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(
        () => this.pending.get(id)?.({ error: { message: `Codex timed out during ${method}.` } }),
        timeoutMs,
      );
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (message.error) reject(new Error(message.error.message || 'Codex request failed.'));
        else resolve(message.result);
      });
      this.send({ id, method, params });
    });
  }
  async checkAccount() {
    await this.request('initialize', {
      clientInfo: { name: 'nodsky', title: 'Nodsky', version: this.version },
      capabilities: { experimentalApi: true },
    });
    this.send({ method: 'initialized', params: {} });
    const result = await this.request('account/read', { refreshToken: false });
    return result?.account?.type === 'chatgpt';
  }
  close(message) {
    if (this.closed) return;
    this.closed = true;
    for (const resolve of this.pending.values())
      resolve({ error: { message: message || 'Cancelled' } });
    this.pending.clear();
    this.child.stdin.end();
    this.child.kill();
    if (message) this.onError?.(message);
  }
}

export class NodskyCodexSession {
  constructor(
    {
      model,
      speed,
      instructions,
      preferences,
      tool,
      maxSteps = 8,
      maxRounds = 20,
      idleMs = 90_000,
      frame,
      observe,
      act,
      validateSteps,
      status = () => {},
      done = () => {},
      error = () => {},
      onMetrics = () => {},
    },
    Transport = CodexAppServerTransport,
  ) {
    Object.assign(this, {
      model,
      speed,
      instructions,
      preferences,
      tool,
      maxSteps,
      maxRounds,
      idleMs,
      frame,
      observe,
      act,
      validateSteps,
      status,
      done,
      error,
      onMetrics,
    });
    this.generation = 0;
    this.closed = false;
    this.current = null;
    this.idleTimer = undefined;
    this.server = new Transport();
    this.server.onError = (message) => this.fail(message);
    this.server.onEvent = (message) => {
      const generation = this.generation;
      this.receive(message).catch((cause) => {
        if (this.generation === generation)
          this.fail(cause instanceof Error ? cause.message : String(cause));
      });
    };
    this.ready = this.start();
    this.ready.catch((cause) => this.fail(cause instanceof Error ? cause.message : String(cause)));
  }

  async start() {
    if (!(await this.server.checkAccount()))
      throw new Error('Sign in with ChatGPT in Codex to use Nodsky.');
    const { data } = await this.server.request('model/list');
    const models = selectCodexModels(data);
    const chosen = this.model ? models.find((item) => item.id === this.model) : models[0];
    if (!chosen) throw new Error('Select an available ChatGPT vision model.');
    this.tier = chosen.tiers.find((item) => item.id === this.speed)?.id;
    const { thread } = await this.server.request('thread/start', {
      model: chosen.id,
      modelProvider: 'openai',
      ephemeral: true,
      cwd: tmpdir(),
      sandbox: 'read-only',
      approvalPolicy: 'never',
      environments: [],
      baseInstructions: `${this.instructions} Only use the ${this.tool.name} function.`,
      developerInstructions: this.preferences || null,
      dynamicTools: [
        {
          type: 'function',
          name: this.tool.name,
          description: this.tool.description,
          inputSchema: this.tool.parameters,
        },
      ],
    });
    this.threadId = thread.id;
    this.armIdle();
    return { model: chosen.id, tier: this.tier ?? null };
  }

  armIdle() {
    clearTimeout(this.idleTimer);
    if (this.idleMs > 0 && !this.current && !this.closed) {
      this.idleTimer = setTimeout(() => this.close(), this.idleMs);
      this.idleTimer.unref?.();
    }
  }

  async ask(text) {
    if (this.closed) return;
    clearTimeout(this.idleTimer);
    const startedAt = performance.now();
    const generation = this.generation;
    await this.ready;
    if (this.closed || generation !== this.generation) return;
    this.status('Looking…');
    const imageUrl = await this.frame();
    if (this.closed || generation !== this.generation) return;
    const hint = this.observe ? await this.observe(imageUrl) : '';
    if (this.closed || generation !== this.generation) return;
    this.status('Thinking…');
    const input = [
      { type: 'image', url: imageUrl },
      ...(hint ? [{ type: 'text', text: hint, text_elements: [] }] : []),
      { type: 'text', text, text_elements: [] },
    ];
    const { turn } = await this.server.request('turn/start', {
      threadId: this.threadId,
      input,
      effort: 'low',
      ...(this.tier ? { serviceTierForTurn: this.tier } : {}),
    });
    if (generation !== this.generation || this.closed) {
      this.abortTurn(turn.id);
      return;
    }
    this.current = {
      id: turn.id,
      reply: '',
      rounds: 0,
      replanned: false,
      pending: false,
      seen: new Set(),
      lastFrame: imageHash(imageUrl),
      startedAt,
      firstActionMs: null,
      lastActionAt: null,
      interActionMs: [],
    };
  }

  async receive({ id, method, params }) {
    const active = this.current;
    if (
      !active ||
      params?.threadId !== this.threadId ||
      (params.turnId || params.turn?.id) !== active.id
    ) {
      if (id != null) this.server.send({ id, result: { success: false, contentItems: [] } });
      return;
    }
    if (method === 'item/tool/call') {
      if (active.pending || id == null || active.seen.has(id))
        throw new Error('Paused · Duplicate or overlapping tool request.');
      active.seen.add(id);
      if (params.tool !== this.tool.name || ++active.rounds > this.maxRounds)
        throw new Error('Paused. Ask to continue.');
      const steps = params.arguments?.steps;
      if (Array.isArray(steps) && steps.length > this.maxSteps && !active.replanned) {
        active.replanned = true;
        this.server.send({
          id,
          result: {
            success: false,
            contentItems: [
              {
                type: 'inputText',
                text: `No actions ran. Send at most ${this.maxSteps} actions including waits, then inspect the screen before continuing.`,
              },
            ],
          },
        });
        return;
      }
      const now = performance.now();
      if (active.firstActionMs === null) active.firstActionMs = Math.round(now - active.startedAt);
      if (active.lastActionAt !== null)
        active.interActionMs.push(Math.round(now - active.lastActionAt));
      active.lastActionAt = now;
      active.pending = true;
      let result;
      try {
        const checked = this.validateSteps ? this.validateSteps(steps) : steps;
        result = await this.act(checked);
      } catch (cause) {
        if (this.current !== active) return;
        throw cause;
      }
      if (this.current !== active) return;
      const imageUrl = await this.frame();
      if (this.current !== active) return;
      const hint = this.observe ? await this.observe(imageUrl) : '';
      if (this.current !== active) return;
      const hash = imageHash(imageUrl);
      const unchanged = Boolean(hash && hash === active.lastFrame);
      const contentItems = [
        {
          type: 'inputText',
          text: [
            result || 'Executed',
            unchanged ? 'Fresh screenshot is unchanged. Refer to the last image in this turn.' : '',
            hint,
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ];
      if (!unchanged) contentItems.push({ type: 'inputImage', imageUrl });
      active.pending = false;
      active.lastFrame = hash;
      this.server.send({ id, result: { success: true, contentItems } });
      this.status('Checking…');
    }
    if (method === 'item/agentMessage/delta' && typeof params.delta === 'string')
      this.status((active.reply += params.delta));
    if (
      method === 'item/completed' &&
      params.item?.type === 'agentMessage' &&
      typeof params.item.text === 'string'
    )
      active.reply = params.item.text;
    if (method === 'turn/completed') {
      if (active.pending) throw new Error('ChatGPT ended the turn during an action.');
      this.current = null;
      this.onMetrics({
        transport: 'codex-app-server',
        firstActionMs: active.firstActionMs,
        interActionMs: active.interActionMs,
        totalMs: Math.round(performance.now() - active.startedAt),
        rounds: active.rounds,
        status: params.turn?.status === 'completed' ? 'completed' : 'failed',
      });
      this.armIdle();
      if (params.turn?.status !== 'completed')
        throw new Error(params.turn?.error?.message || 'ChatGPT request interrupted.');
      this.done(active.reply || 'Done');
    }
  }

  abortTurn(turnId) {
    this.server.request('turn/interrupt', { threadId: this.threadId, turnId }).catch(() => {});
  }

  interrupt() {
    this.generation++;
    if (this.current) this.abortTurn(this.current.id);
    this.current = null;
    this.armIdle();
  }

  close() {
    this.closed = true;
    this.generation++;
    clearTimeout(this.idleTimer);
    this.current = null;
    this.server.close();
  }

  fail(message) {
    if (!this.closed) {
      this.close();
      this.error(message);
    }
  }
}
