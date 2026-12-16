import { readChatStreamMessage } from './chat-stream.mjs';
import { imageHash } from './capture.mjs';
import { pointTarget } from './control-map.mjs';
import { normalizeGatewayBaseUrl, providerEndpoints, validLocalModelId } from './providers.mjs';

export function parsePointMarker(content, text) {
  const match =
    /^\[\s*(?:\(\s*(\d{1,4})\s*,\s*(\d{1,4})\s*\)|(\d{1,4})\s*,\s*(\d{1,4}))\s*\]$/.exec(
      String(content ?? '').trim(),
    );
  if (!match) throw new Error('Could not locate that control.');
  const x = Number(match[1] ?? match[3]);
  const y = Number(match[2] ?? match[4]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 1000 || y > 1000)
    throw new Error('Could not locate that control.');
  return { action: 'label', text, x, y };
}

export class NodskyVisionClient {
  constructor({
    provider,
    model,
    apiKey = '',
    baseUrl = '',
    instructions,
    preferences = '',
    language = 'auto',
    tool,
    maxSteps = 8,
    maxRounds = 20,
    request = fetch,
    frame,
    observe,
    act,
    validateSteps,
    status = () => {},
    done = () => {},
    error = () => {},
  }) {
    Object.assign(this, {
      provider,
      model,
      apiKey,
      baseUrl,
      instructions,
      preferences,
      language,
      tool,
      maxSteps,
      maxRounds,
      request,
      frame,
      observe,
      act,
      validateSteps,
      status,
      done,
      error,
    });
    this.history = [];
    this.closed = false;
    this.round = null;
  }

  endpoint() {
    if (this.provider === 'ollama') return `${providerEndpoints.ollama}/api/chat`;
    if (this.provider === 'studio') return `${providerEndpoints.studio}/v1/chat/completions`;
    if (this.provider === 'openrouter') return `${providerEndpoints.openrouter}/chat/completions`;
    if (this.provider === 'vercel') return `${providerEndpoints.vercel}/chat/completions`;
    if (this.provider === 'custom')
      return `${normalizeGatewayBaseUrl(this.baseUrl)}/chat/completions`;
    throw new Error(`Unsupported Nodsky provider: ${String(this.provider)}.`);
  }

  headers() {
    return {
      'content-type': 'application/json',
      ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
    };
  }

  async verifyLocal(signal) {
    if (this.provider !== 'ollama' && this.provider !== 'studio') return;
    if (!validLocalModelId(this.model)) throw new Error('Use a locally installed vision model.');
    const url =
      this.provider === 'studio'
        ? `${providerEndpoints.studio}/v1/models`
        : `${providerEndpoints.ollama}/api/tags`;
    const response = await this.request(url, {
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
    });
    if (!response.ok)
      throw new Error(
        `${this.provider === 'studio' ? 'MonstarX Studio' : 'Ollama'} returned HTTP ${response.status}.`,
      );
    const data = await response.json();
    const ids =
      this.provider === 'studio'
        ? (data?.data ?? []).map((item) => item.id)
        : (data?.models ?? []).map((item) => item.name);
    if (!ids.includes(this.model))
      throw new Error(`Model ${this.model} is not loaded on ${this.provider}.`);
  }

  async complete(messages, pointOnly, signal) {
    const isOllama = this.provider === 'ollama';
    const isStudio = this.provider === 'studio';
    const schemaFormat = {
      type: 'object',
      properties: {
        answer: { type: 'string' },
        steps: { ...this.tool.parameters.properties.steps, minItems: 0 },
      },
      required: ['answer', 'steps'],
      additionalProperties: false,
    };
    const body = isOllama
      ? {
          model: this.model,
          stream: false,
          messages,
          ...(pointOnly ? {} : { format: schemaFormat }),
          think: false,
          options: { temperature: 0, num_predict: pointOnly ? 80 : 384 },
        }
      : isStudio
        ? {
            model: this.model,
            stream: false,
            messages,
            temperature: 0,
            max_tokens: pointOnly ? 80 : 384,
            chat_template_kwargs: { enable_thinking: false },
          }
        : {
            model: this.model,
            stream: true,
            messages,
            temperature: 0,
            ...(pointOnly
              ? { max_tokens: 80 }
              : {
                  tools: [{ type: 'function', function: this.tool }],
                  tool_choice: 'auto',
                }),
          };
    const response = await this.request(this.endpoint(), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${this.provider} returned HTTP ${response.status}.`);
    if (isOllama) {
      const data = await response.json();
      if (typeof data?.message?.content !== 'string')
        throw new Error('Missing local model response.');
      return { text: data.message.content };
    }
    if (isStudio) {
      const data = await response.json();
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== 'string') throw new Error('Missing local model response.');
      return { text: content };
    }
    const message = await readChatStreamMessage(response, signal, undefined, this.provider);
    if (message?.tool_calls?.length) {
      const call = message.tool_calls[0];
      const args = JSON.parse(call.function.arguments);
      return { toolCall: { id: call.id, name: call.function.name, args }, message };
    }
    return { text: typeof message?.content === 'string' ? message.content : '' };
  }

  async ask(text) {
    if (this.closed) return;
    this.round?.abort();
    const controller = (this.round = new AbortController());
    const { signal } = controller;
    const isLocalJson = this.provider === 'ollama' || this.provider === 'studio';
    const target = pointTarget(text, this.language, 160)?.label;
    let lastHash;
    let rejected = false;
    let retryText;
    try {
      const messages = target
        ? []
        : [
            {
              role: 'system',
              content:
                this.instructions +
                (isLocalJson
                  ? ' Reply with JSON only: {"answer":"short final answer","steps":[]}.'
                  : '') +
                (this.preferences ? `\n${this.preferences}` : ''),
            },
            ...this.history,
          ];
      for (let round = 0; round < this.maxRounds; round++) {
        signal.throwIfAborted();
        await this.verifyLocal(signal);
        this.status('Looking…');
        const imageUrl = await this.frame();
        signal.throwIfAborted();
        if (typeof imageUrl !== 'string' || !imageUrl.startsWith('data:image/'))
          throw new Error('Missing screen image.');
        const hint = this.observe ? await this.observe(imageUrl) : '';
        signal.throwIfAborted();
        const hash = imageHash(imageUrl);
        const unchanged = Boolean(round > 0 && lastHash && hash && hash === lastHash);
        lastHash = hash;
        const prompt = target
          ? `Point to the center of the ${target} in this screenshot. Return only one [x,y] pair, normalized from 0 to 1000 with origin at the top left.`
          : retryText || (round ? 'Here is the updated screen. Continue only if needed.' : text);
        retryText = undefined;
        const annotated = [
          unchanged ? 'Fresh screenshot is unchanged. Refer to the last image.' : '',
          hint,
          prompt,
        ]
          .filter(Boolean)
          .join('\n');
        if (this.provider === 'ollama') {
          messages.push({
            role: 'user',
            content: annotated,
            ...(unchanged ? {} : { images: [imageUrl.slice(imageUrl.indexOf(',') + 1)] }),
          });
        } else {
          messages.push({
            role: 'user',
            content: unchanged
              ? annotated
              : [
                  { type: 'image_url', image_url: { url: imageUrl } },
                  { type: 'text', text: annotated },
                ],
          });
        }
        this.status('Thinking…');
        const reply = await this.complete(messages, Boolean(target), signal);
        signal.throwIfAborted();
        if (target) {
          const step = parsePointMarker(reply.text, target);
          await this.act([step]);
          if (!signal.aborted) this.done(`Marked · ${target}`);
          return;
        }
        let steps;
        let answer = '';
        if (reply.toolCall) {
          if (reply.toolCall.name !== this.tool.name)
            throw new Error(`Unsupported tool ${reply.toolCall.name}.`);
          steps = reply.toolCall.args?.steps;
          messages.push(reply.message);
        } else {
          if (isLocalJson) {
            let parsed;
            try {
              parsed = JSON.parse(reply.text);
            } catch {
              throw new Error('The local model did not return valid JSON.');
            }
            if (!Array.isArray(parsed?.steps) || typeof parsed?.answer !== 'string')
              throw new Error('Invalid local model response.');
            steps = parsed.steps;
            answer = parsed.answer;
          } else {
            answer = reply.text;
            steps = [];
          }
          messages[messages.length - 1] = { role: 'user', content: prompt };
          messages.push({ role: 'assistant', content: reply.text });
        }
        if (!steps?.length) {
          this.history = [
            ...this.history,
            { role: 'user', content: text },
            { role: 'assistant', content: answer },
          ].slice(-8);
          this.done(answer || 'Done');
          return;
        }
        let checked;
        try {
          if (!Array.isArray(steps) || steps.length > this.maxSteps)
            throw new Error(`Expected 1-${this.maxSteps} actions.`);
          checked = this.validateSteps ? this.validateSteps(steps) : steps;
        } catch (cause) {
          if (rejected) throw cause;
          rejected = true;
          const message = cause instanceof Error ? cause.message : String(cause);
          retryText = `Rejected before running any step: ${message}. Nothing changed. Reply again following the schema.`;
          if (reply.toolCall)
            messages.push({ role: 'tool', tool_call_id: reply.toolCall.id, content: retryText });
          continue;
        }
        const outcome = await this.act(checked);
        signal.throwIfAborted();
        if (reply.toolCall)
          messages.push({
            role: 'tool',
            tool_call_id: reply.toolCall.id,
            content: outcome || 'Executed',
          });
        else if (outcome) messages.push({ role: 'user', content: outcome });
      }
      throw new Error(`Paused after ${this.maxRounds} steps. Ask to continue.`);
    } catch (cause) {
      if (!signal.aborted) this.fail(cause instanceof Error ? cause.message : String(cause));
    }
  }

  interrupt() {
    this.round?.abort();
  }

  close() {
    this.closed = true;
    this.round?.abort();
    this.history = [];
  }

  fail(message) {
    if (!this.closed) {
      this.close();
      this.error(message);
    }
  }
}
