export const providerDefaults = {
  chatgpt: '',
  openrouter: 'google/gemini-4-neon',
  vercel: 'google/gemini-4-neon-fast',
  custom: '',
  ollama: 'qwen3-vl:2b-instruct',
  studio: '',
};

export const providerEndpoints = {
  openrouter: 'https://openrouter.ai/api/v1',
  vercel: 'https://ai-gateway.vercel.sh/v1',
  ollama: 'http://127.0.0.1:11434',
  studio: 'http://127.0.0.1:1234',
};

export const providerEnvKeys = {
  openrouter: 'OPENROUTER_API_KEY',
  vercel: 'AI_GATEWAY_API_KEY',
  custom: 'NODSKY_CUSTOM_API_KEY',
};

export function normalizeGatewayBaseUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? '').trim());
  } catch {
    throw new Error('Enter a valid gateway base URL.');
  }
  if (url.username || url.password || url.search || url.hash)
    throw new Error('Gateway URL must not include credentials, query strings, or fragments.');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
    throw new Error('Gateway URL must use HTTPS (or HTTP on localhost only).');
  return url.href.replace(/\/+$/, '');
}

export function validLocalModelId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9._:/-]{1,160}$/.test(value.trim());
}

export function validProviderModel(provider, model) {
  if (typeof model !== 'string') return false;
  if (provider === 'ollama' || provider === 'studio') return validLocalModelId(model);
  if (provider === 'custom') return Boolean(model.trim()) && /^[^\p{Cc}]{1,256}$/u.test(model);
  return /^[~a-zA-Z0-9._:/-]{1,160}$/.test(model);
}

export function resolveProviderApiKey(provider, config = {}, env = process.env) {
  if (provider === 'custom') {
    const envRoot =
      env.NODSKY_CUSTOM_API_KEY && env.NODSKY_CUSTOM_BASE_URL
        ? (() => {
            try {
              return normalizeGatewayBaseUrl(env.NODSKY_CUSTOM_BASE_URL);
            } catch {
              return '';
            }
          })()
        : '';
    if (
      envRoot &&
      config.customBaseUrl &&
      normalizeGatewayBaseUrl(config.customBaseUrl) === envRoot
    )
      return env.NODSKY_CUSTOM_API_KEY;
    return config.customApiKey ?? '';
  }
  const envName = providerEnvKeys[provider];
  if (envName && env[envName]) return env[envName];
  return config.keys?.[provider] ?? '';
}

export async function discoverLocalModels(provider, request = fetch, signal) {
  if (provider === 'ollama') {
    const response = await request(`${providerEndpoints.ollama}/api/tags`, {
      redirect: 'error',
      signal: signal ?? AbortSignal.timeout(3_000),
    });
    if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}.`);
    const data = await response.json();
    return Array.isArray(data?.models)
      ? data.models.map((item) => item.name).filter(validLocalModelId)
      : [];
  }
  if (provider === 'studio') {
    const response = await request(`${providerEndpoints.studio}/v1/models`, {
      redirect: 'error',
      signal: signal ?? AbortSignal.timeout(3_000),
    });
    if (!response.ok) throw new Error(`MonstarX Studio returned HTTP ${response.status}.`);
    const data = await response.json();
    return Array.isArray(data?.data)
      ? data.data.map((item) => item.id).filter(validLocalModelId)
      : [];
  }
  return [];
}

export async function discoverGatewayVisionModels(provider, request = fetch, signal) {
  const endpoint =
    provider === 'openrouter'
      ? `${providerEndpoints.openrouter}/models`
      : provider === 'vercel'
        ? `${providerEndpoints.vercel}/models`
        : '';
  if (!endpoint) return [];
  const response = await request(endpoint, {
    redirect: 'error',
    signal: signal ?? AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`${provider} returned HTTP ${response.status}.`);
  const data = await response.json();
  const rows = Array.isArray(data?.data) ? data.data : [];
  return rows
    .filter((entry) => {
      const inputs = entry?.architecture?.input_modalities ?? entry?.input_modalities ?? [];
      const supportsImages = Array.isArray(inputs) && inputs.includes('image');
      const supportedParams = entry?.supported_parameters ?? [];
      const supportsTools =
        !Array.isArray(supportedParams) ||
        supportedParams.length === 0 ||
        supportedParams.includes('tools');
      return typeof entry?.id === 'string' && supportsImages && supportsTools;
    })
    .map((entry) => ({ id: entry.id, name: entry.name ?? entry.id }));
}
