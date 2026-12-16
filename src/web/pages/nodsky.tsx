import { useEffect, useRef, useState } from 'react';
import type { LiveTrace } from '../../shared/nodsky-trace';
import type { Message } from '../../shared/contracts';
import {
  nodskyGeminiLiveModels,
  type ModelEffort,
  type ModelSelection,
  type ModelsResponse,
  type NodskyGeminiLiveModelId,
} from '../../shared/models';
import { api, apiResponse, apiStream, errorMessage, responseError } from '../lib/api';
import { skyBridge } from '../lib/desktop';
import { Button, Dialog, DialogContent, DialogTitle } from '../components/ui';
import { NodAvatar } from '../components/bot-avatar';
import { ArrowUp, Globe, Mic, Monitor, Settings, Square, X } from '../components/icons';
import { ComputerUseSettings } from '../components/computer-use-settings';
import './nodsky.css';

function LiveHistory() {
  const [runs, setRuns] = useState<LiveTrace[]>([]);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const run = runs[selected];
  async function load(clear = false) {
    setBusy(true);
    setError('');
    setConfirm(false);
    try {
      if (clear) await api('/api/nodsky/live/history', { method: 'DELETE' });
      setRuns(clear ? [] : await api<LiveTrace[]>('/api/nodsky/live/history'));
      setSelected(0);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="sky-history"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary>Live diagnostics</summary>
      <p>
        Last 10 finished runs on this device. No prompts, screenshots, field values or replies.
        Step-verified runs mark complete only after an independent check passes.
      </p>
      <div className="sky-model-row">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void load()}>
          Refresh
        </Button>
        {runs.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => (confirm ? void load(true) : setConfirm(true))}
          >
            {confirm ? 'Confirm clear' : 'Clear history'}
          </Button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {!run && !error && <p>{busy ? 'Loading…' : 'No finished runs yet.'}</p>}
      {run && (
        <>
          <select
            aria-label="Diagnostic run"
            value={selected}
            onChange={(e) => {
              setConfirm(false);
              setSelected(Number(e.target.value));
            }}
          >
            {runs.map((r, i) => (
              <option key={i} value={i}>
                {new Date(r.started).toLocaleString()} · {r.outcome}
              </option>
            ))}
          </select>
          <p>
            {run.model} · {run.mode} · {(run.durationMs / 1000).toFixed(2)} s
          </p>
          <ol>
            {run.events.map((item, i) => (
              <li key={i}>
                <span>+{(item.atMs / 1000).toFixed(2)}s</span>
                <span>
                  {[
                    item.round ? 'R' + item.round : '',
                    item.action ?? (item.event === 'model' ? 'first response' : item.event),
                    item.scope ?? item.stage,
                    item.source,
                    item.decision,
                    item.count !== undefined ? String(item.count) : '',
                    item.controls,
                    item.screen,
                    item.focus ? 'focus ' + item.focus : '',
                    item.reason,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <span>{item.durationMs !== undefined ? item.durationMs + ' ms' : ''}</span>
              </li>
            ))}
          </ol>
          {run.truncated && <p>Only the first 512 events are shown.</p>}
        </>
      )}
    </details>
  );
}

function BrainGraphView() {
  const [graph, setGraph] = useState<{
    nodes: Array<{
      id: string;
      kind: string;
      scope: string;
      label: string;
      count: number;
      failures: number;
      stale?: boolean;
    }>;
    edges: Array<{ src: string; rel: string; dst: string }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  async function load(clear = false) {
    setBusy(true);
    setError('');
    setConfirm(false);
    try {
      if (clear) await api('/api/nodsky/live/brain', { method: 'DELETE' });
      setGraph(
        clear
          ? { nodes: [], edges: [] }
          : await api<{
              nodes: Array<{
                id: string;
                kind: string;
                scope: string;
                label: string;
                count: number;
                failures: number;
                stale?: boolean;
              }>;
              edges: Array<{ src: string; rel: string; dst: string }>;
            }>('/api/nodsky/live/brain'),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const activeNodes = graph?.nodes.filter((item) => !item.stale) ?? [];
  return (
    <details
      className="sky-history"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary>Brain graph</summary>
      <p>
        Local app quirks, aliases, recipes and failure patterns on this device. No secrets or screen
        text.
      </p>
      <div className="sky-model-row">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void load()}>
          Refresh
        </Button>
        {graph && graph.nodes.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => (confirm ? void load(true) : setConfirm(true))}
          >
            {confirm ? 'Confirm clear' : 'Clear brain'}
          </Button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {!graph && !error && <p>{busy ? 'Loading…' : 'Open to inspect.'}</p>}
      {graph && (
        <>
          <p>
            {activeNodes.length} active nodes · {graph.edges.length} edges
          </p>
          {activeNodes.length > 0 && (
            <ol>
              {activeNodes.slice(0, 20).map((item) => (
                <li key={item.id}>
                  <span>{item.kind}</span>
                  <span>
                    {item.scope} · {item.label}
                  </span>
                  <span>
                    {item.count}/{item.failures}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </details>
  );
}

function LiveView({
  id,
  source,
  working,
  live = false,
}: {
  id: string;
  source: 'screen' | 'window';
  working: boolean;
  live?: boolean;
}) {
  const [frame, setFrame] = useState('');
  const [issue, setIssue] = useState('');
  const isLiveWindow = source === 'window' && live;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url = '';
    let timer: number;
    function clear() {
      if (url) URL.revokeObjectURL(url);
      url = '';
      setFrame('');
    }
    async function capture() {
      if (signal.aborted) return;
      if (document.hidden || (!working && source === 'window' && !isLiveWindow)) {
        clear();
        timer = window.setTimeout(capture, 600);
        return;
      }
      try {
        const endpoint = isLiveWindow
          ? '/api/nodsky/live/frame'
          : '/api/nodsky/' + id + '/' + source;
        const response = await apiResponse(endpoint, {
          cache: 'no-store',
          signal,
        });
        if (!response.ok && response.status !== 404) throw await responseError(response, signal);
        const image = response.status === 200 ? await response.blob() : null;
        if (signal.aborted) return;
        if (
          !image ||
          document.hidden ||
          (source === 'screen' && response.headers.get('x-screen-state') !== 'live')
        ) {
          clear();
        } else {
          if (url) URL.revokeObjectURL(url);
          url = URL.createObjectURL(image);
          setFrame(url);
        }
        setIssue('');
      } catch (error) {
        if (signal.aborted) return;
        clear();
        setIssue(errorMessage(error));
      }
      if (!signal.aborted)
        timer = window.setTimeout(
          capture,
          working ? 400 : isLiveWindow ? 1000 : source === 'screen' ? 2200 : 1000,
        );
    }
    const hide = () => {
      if (document.hidden) clear();
    };
    document.addEventListener('visibilitychange', hide);
    void capture();
    return () => {
      document.removeEventListener('visibilitychange', hide);
      controller.abort();
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [source, id, working, isLiveWindow]);
  return (
    <div className="sky-live">
      {frame && (source === 'screen' || working || isLiveWindow) ? (
        <img
          src={frame}
          alt={
            source === 'screen'
              ? 'Nodsky browser'
              : isLiveWindow
                ? 'Live desktop frame'
                : 'Active app window'
          }
        />
      ) : (
        <span>
          {issue ||
            (source === 'screen'
              ? 'Waiting for a browser page…'
              : isLiveWindow
                ? 'The live frame appears once Gemini Live captures the screen.'
                : 'The app window appears while Nodsky works in it.')}
        </span>
      )}
    </div>
  );
}

export function Nodsky({
  id,
  model,
  messages,
  working,
  stopping,
  ready,
  error,
  send,
  stop,
  review,
}: {
  id: string;
  model?: ModelSelection;
  messages: Pick<Message, 'text' | 'role'>[];
  working: boolean;
  stopping: boolean;
  ready: boolean;
  error: string;
  send: (text: string) => Promise<{ sent: boolean }>;
  stop: () => Promise<boolean | undefined>;
  review: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [source, setSource] = useState<'screen' | 'window'>();
  const [settings, setSettings] = useState(false);
  const [localStatus, setLocalStatus] = useState('');
  const [localError, setLocalError] = useState('');
  const [statusLabel, setStatusLabel] = useState('Local fast path');
  const [liveWorking, setLiveWorking] = useState(false);
  const [delegated, setDelegated] = useState(false);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceStateText, setVoiceStateText] = useState('');
  const [dismissedText, setDismissedText] = useState('');
  const [ledger, setLedger] = useState<Array<{ index: number; fact: string }>>([]);
  const [liveStatus, setLiveStatus] = useState<{
    available: boolean;
    connected: boolean;
    models: ReadonlyArray<{ id: NodskyGeminiLiveModelId; name: string }>;
  }>({ available: false, connected: false, models: nodskyGeminiLiveModels });
  const liveAbort = useRef<AbortController | null>(null);
  const voiceActiveRef = useRef(false);
  const voiceCleanup = useRef<(() => void) | null>(null);
  const consoleRef = useRef<HTMLElement>(null);
  const [modelCatalog, setModelCatalog] = useState<ModelsResponse | null>(null);
  const [modelSaving, setModelSaving] = useState(false);
  const [modelRefreshing, setModelRefreshing] = useState(false);
  const [modelError, setModelError] = useState('');
  const [selectedModel, setSelectedModel] = useState<ModelSelection | undefined>(model);
  const [prefs, setPrefs] = useState<{
    pointerMode: 'sensitive' | 'standard' | 'controller';
    slowPointer: boolean;
    shareControls: boolean;
    language: string;
    customInstructions: string;
    speedTier: '' | 'fast' | 'ultrafast';
    engine: 'nod' | 'gemini-live';
    geminiModel: NodskyGeminiLiveModelId;
    nativeBackend?: string;
  }>({
    pointerMode: 'sensitive',
    slowPointer: false,
    shareControls: true,
    language: 'auto',
    customInstructions: '',
    speedTier: '',
    engine: 'nod',
    geminiModel: 'gemini-4-live',
  });
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const stoppingLive = useRef<Promise<boolean> | null>(null);
  const busy = working || liveWorking || delegated;
  const latest = messages.at(-1);
  const displayReply = localStatus || (prefs.engine === 'gemini-live' ? '' : latest?.text || '');
  const activeError = localError || error;
  const showReply = Boolean(
    activeError ||
    (displayReply && displayReply !== dismissedText && (messages.length > 1 || localStatus)),
  );
  useEffect(() => {
    const bridge = skyBridge();
    const offOpen = bridge?.onSkyOpen?.(() => input.current?.focus());
    const offError = bridge?.onSkyError?.((message) => {
      setLocalError(message);
      setLocalStatus('');
    });
    const offStatus = bridge?.onSkyStatus?.((message) => {
      setLocalStatus(message);
      setLocalError('');
    });
    return () => {
      offOpen?.();
      offError?.();
      offStatus?.();
    };
  }, []);
  useEffect(() => {
    void skyBridge()
      ?.getSkyPrefs?.()
      .then((loaded) => {
        if (loaded)
          setPrefs((current) => ({
            ...current,
            ...loaded,
            engine: loaded.engine === 'gemini-live' ? 'gemini-live' : 'nod',
            geminiModel:
              loaded.geminiModel === 'gemini-3.8-live' ? 'gemini-3.8-live' : 'gemini-4-live',
          }));
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    const element = consoleRef.current;
    const resize = skyBridge()?.resizeSky;
    if (!element || !resize) return;
    const update = () => {
      const expanded = Boolean(settings || source);
      const height = expanded ? 510 : element.offsetHeight + 2;
      void resize(height, expanded).catch(() => {});
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [settings, source, showReply, voiceActive]);
  useEffect(() => {
    return () => {
      voiceCleanup.current?.();
      voiceCleanup.current = null;
    };
  }, []);
  useEffect(() => {
    if (!settings) return;
    setModelError('');
    void api<ModelsResponse>('/api/models')
      .then((loaded) => setModelCatalog(loaded))
      .catch((cause: unknown) => setModelError(errorMessage(cause)));
    void api<{
      available: boolean;
      connected: boolean;
      models: ReadonlyArray<{ id: NodskyGeminiLiveModelId; name: string }>;
    }>('/api/nodsky/live')
      .then((loaded) => setLiveStatus(loaded))
      .catch(() => {});
    void skyBridge()
      ?.getSkyPrefs?.()
      .then((loaded) => {
        if (loaded)
          setPrefs((current) => ({
            ...current,
            ...loaded,
            engine: loaded.engine === 'gemini-live' ? 'gemini-live' : 'nod',
            geminiModel:
              loaded.geminiModel === 'gemini-3.8-live' ? 'gemini-3.8-live' : 'gemini-4-live',
          }));
      })
      .catch(() => {});
  }, [settings]);
  const visionConnections = (modelCatalog?.connections ?? [])
    .filter((connection) => connection.status === 'connected')
    .map((connection) => ({
      ...connection,
      models: connection.models.filter(
        (entry) => !entry.audio && entry.images && entry.efforts.length > 0,
      ),
    }))
    .filter((connection) => connection.models.length > 0);
  const activeConnection = visionConnections.find(
    (connection) => connection.id === selectedModel?.connectionId,
  );
  const activeModel = activeConnection?.models.find((entry) => entry.id === selectedModel?.modelId);
  async function saveModel(next: ModelSelection) {
    setModelSaving(true);
    setModelError('');
    try {
      await api('/api/bots/' + id, {
        method: 'PATCH',
        body: JSON.stringify({ model: next }),
      });
      setSelectedModel(next);
    } catch (cause) {
      setModelError(errorMessage(cause));
    } finally {
      setModelSaving(false);
    }
  }
  async function refreshModels() {
    const connectionId = activeConnection?.id ?? visionConnections[0]?.id;
    if (!connectionId) return;
    setModelRefreshing(true);
    setModelError('');
    try {
      const updated = await api<ModelsResponse>(
        '/api/models/connections/' + connectionId + '/refresh',
        { method: 'POST', body: '{}' },
      );
      setModelCatalog(updated);
    } catch (cause) {
      setModelError(errorMessage(cause));
    } finally {
      setModelRefreshing(false);
    }
  }
  async function updatePrefs(
    patch: Partial<{
      pointerMode: 'sensitive' | 'standard' | 'controller';
      slowPointer: boolean;
      shareControls: boolean;
      language: string;
      customInstructions: string;
      speedTier: '' | 'fast' | 'ultrafast';
      engine: 'nod' | 'gemini-live';
      geminiModel: NodskyGeminiLiveModelId;
    }>,
  ) {
    if (voiceActive && patch.shareControls !== undefined) await stopVoice();
    setPrefs((current) => ({ ...current, ...patch }));
    await skyBridge()
      ?.setSkyPrefs?.(patch)
      .catch(() => {});
  }
  function subscribeLiveEvents(
    signal: AbortSignal,
    audio?: { playAudioChunk: (data: string) => void; clearPlayback: () => void },
  ) {
    return apiStream('/api/nodsky/live/events', { signal }, async (body) => {
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        for (let idx = buffer.indexOf('\n\n'); idx >= 0; idx = buffer.indexOf('\n\n')) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          for (const line of block.split('\n')) {
            if (!line.startsWith('data:')) continue;
            try {
              const payload = JSON.parse(line.slice(5).trim()) as {
                type?: string;
                text?: string;
                data?: string;
                message?: string;
                entries?: Array<{ index: number; fact: string }>;
                result?: {
                  reply?: string;
                  steps?: string[];
                  actionsRun: number;
                  unchanged?: boolean;
                  verified?: boolean;
                  ledger?: Array<{ index: number; fact: string }>;
                };
              };
              if (payload.type === 'status' && payload.text) setVoiceStateText(payload.text);
              else if (payload.type === 'transcript' && payload.text) setLocalStatus(payload.text);
              else if (payload.type === 'reply' && payload.text) setLocalStatus(payload.text);
              else if (payload.type === 'ledger' && Array.isArray(payload.entries)) {
                setLedger(payload.entries);
              } else if (payload.type === 'audio' && payload.data && audio) {
                setVoiceStateText('Speaking…');
                audio.playAudioChunk(payload.data);
              } else if (payload.type === 'stopped') {
                audio?.clearPlayback();
                if (!voiceActiveRef.current) setVoiceStateText('');
              } else if (payload.type === 'done' && payload.result?.reply) {
                if (Array.isArray(payload.result.ledger)) setLedger(payload.result.ledger);
                setLocalStatus(liveReply(payload.result));
                setVoiceStateText(voiceActiveRef.current ? 'Listening…' : '');
              } else if (payload.type === 'error' && payload.message) {
                setLocalError(payload.message);
              }
            } catch {}
          }
        }
      }
    }).catch(() => {});
  }
  async function stopVoice() {
    voiceActiveRef.current = false;
    voiceCleanup.current?.();
    voiceCleanup.current = null;
    setVoiceActive(false);
    setVoiceStateText('');
    await api('/api/nodsky/live/voice', {
      method: 'POST',
      body: JSON.stringify({ action: 'stop', model: prefs.geminiModel }),
    }).catch(() => {});
  }
  async function startVoice() {
    if (voiceActive) {
      await stopVoice();
      return;
    }
    setLocalError('');
    setDismissedText('');
    if (prefs.engine !== 'gemini-live') {
      await updatePrefs({ engine: 'gemini-live' });
    }
    const controller = new AbortController();
    let micStream: MediaStream | null = null;
    let captureCtx: AudioContext | null = null;
    let playbackCtx: AudioContext | null = null;
    let flushTimer: number | null = null;
    let nextPlayTime = 0;
    const pcmChunks: Uint8Array[] = [];
    const clearPlayback = () => {
      nextPlayTime = 0;
    };
    const playAudioChunk = (base64: string) => {
      if (!playbackCtx) return;
      if (playbackCtx.state === 'suspended') void playbackCtx.resume();
      const raw = atob(base64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      const view = new DataView(bytes.buffer);
      const samples = new Float32Array(Math.floor(bytes.byteLength / 2));
      for (let i = 0; i < samples.length; i++) {
        samples[i] = view.getInt16(i * 2, true) / 32768;
      }
      if (!samples.length) return;
      const audioBuffer = playbackCtx.createBuffer(1, samples.length, 24000);
      audioBuffer.copyToChannel(samples, 0);
      const sourceNode = playbackCtx.createBufferSource();
      sourceNode.buffer = audioBuffer;
      sourceNode.connect(playbackCtx.destination);
      const now = playbackCtx.currentTime;
      const startAt = Math.max(now, nextPlayTime);
      sourceNode.start(startAt);
      nextPlayTime = startAt + audioBuffer.duration;
    };
    const flushAudio = () => {
      if (!pcmChunks.length || controller.signal.aborted) return;
      let total = 0;
      for (const chunk of pcmChunks) total += chunk.byteLength;
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of pcmChunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      pcmChunks.length = 0;
      let binary = '';
      const stride = 0x8000;
      for (let i = 0; i < merged.length; i += stride) {
        binary += String.fromCharCode(...merged.subarray(i, i + stride));
      }
      void api('/api/nodsky/live/audio', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({ data: btoa(binary) }),
      }).catch(() => {});
    };
    const cleanup = () => {
      controller.abort();
      if (flushTimer !== null) clearInterval(flushTimer);
      micStream?.getTracks().forEach((track) => track.stop());
      void captureCtx?.close().catch(() => {});
      void playbackCtx?.close().catch(() => {});
    };
    voiceCleanup.current = cleanup;
    try {
      setVoiceStateText('Connecting…');
      const latestPrefs = await skyBridge()
        ?.getSkyPrefs?.()
        .catch(() => undefined);
      await api('/api/nodsky/live/voice', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          action: 'start',
          model: latestPrefs?.geminiModel ?? prefs.geminiModel,
          shareControls: latestPrefs?.shareControls ?? prefs.shareControls,
          customInstructions: latestPrefs?.customInstructions ?? prefs.customInstructions,
        }),
      });
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      if (controller.signal.aborted) {
        cleanup();
        return;
      }
      captureCtx = new AudioContext({ sampleRate: 16000 });
      playbackCtx = new AudioContext({ sampleRate: 24000 });
      await captureCtx.audioWorklet.addModule('/nodsky-pcm.js');
      if (controller.signal.aborted) {
        cleanup();
        return;
      }
      const node = new AudioWorkletNode(captureCtx, 'nodsky-pcm');
      node.port.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) pcmChunks.push(new Uint8Array(event.data));
      };
      captureCtx.createMediaStreamSource(micStream).connect(node);
      await captureCtx.resume();
      flushTimer = window.setInterval(flushAudio, 80);
      voiceActiveRef.current = true;
      setVoiceActive(true);
      setVoiceStateText('Listening…');
      setStatusLabel('Gemini Live');
      void subscribeLiveEvents(controller.signal, { playAudioChunk, clearPlayback });
    } catch (cause) {
      cleanup();
      voiceCleanup.current = null;
      voiceActiveRef.current = false;
      setVoiceActive(false);
      setVoiceStateText('');
      if (!controller.signal.aborted) setLocalError(errorMessage(cause));
    }
  }
  function stopLive() {
    stoppingLive.current ??= cancelLive().finally(() => {
      stoppingLive.current = null;
    });
    return stoppingLive.current;
  }
  async function cancelLive() {
    const controller = liveAbort.current;
    liveAbort.current = null;
    try {
      if (voiceActive) await stopVoice();
      await api('/api/nodsky/live/stop', { method: 'POST', body: '{}' });
      setDelegated(false);
      setVoiceStateText('');
      return true;
    } catch (cause) {
      setLocalError(errorMessage(cause));
      return false;
    } finally {
      controller?.abort();
      if (!liveAbort.current) {
        setLiveWorking(false);
      }
    }
  }
  function liveReply(result: {
    reply?: string;
    steps?: string[];
    actionsRun: number;
    unchanged?: boolean;
    verified?: boolean;
    ledger?: Array<{ index: number; fact: string }>;
  }) {
    return [
      result.ledger?.length
        ? 'Verified · ' + result.ledger.map((item) => `${item.index}. ${item.fact}`).join(' | ')
        : result.steps?.length
          ? 'Desktop acknowledgements · ' + result.steps.join(' → ')
          : '',
      result.actionsRun === 0 && !result.verified
        ? 'No desktop input confirmed.'
        : result.verified === false
          ? 'Unverified on live screen.'
          : result.unchanged
            ? 'Screen unchanged. Result unverified.'
            : '',
      result.reply,
    ]
      .filter(Boolean)
      .join('\n');
  }
  type BackgroundStatus = {
    state: 'idle' | 'running' | 'verified' | 'unverified' | 'failed' | 'stopped';
    result?: Parameters<typeof liveReply>[0];
    error?: string;
  };
  function showBackground(job: BackgroundStatus) {
    setDelegated(job.state === 'running');
    setStatusLabel('Delegated task');
    if (job.error) setLocalError(job.error);
    if (job.result?.ledger) setLedger(job.result.ledger);
    setLocalStatus(
      job.result
        ? liveReply(job.result)
        : job.state === 'idle'
          ? 'No delegated task.'
          : job.state === 'running'
            ? 'Running on this Mac. Use Stop to cancel.'
            : 'Task ' + job.state + '.',
    );
  }
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const job = await api<BackgroundStatus>('/api/nodsky/live/task', {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (job.state === 'running') {
          if (!delegated) showBackground(job);
          else timer = setTimeout(() => void poll(), 900);
        } else if (delegated) {
          setVoiceStateText('');
          showBackground(job);
        }
      } catch (error) {
        if (delegated && !controller.signal.aborted) {
          setLocalError(errorMessage(error));
          timer = setTimeout(() => void poll(), 2000);
        }
      }
    };
    if (delegated) void subscribeLiveEvents(controller.signal).catch(() => {});
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [delegated]);
  async function delegateTask(text: string) {
    if (!text) throw new Error('Enter a task after /delegate.');
    if (busy || voiceActive)
      throw new Error('Stop the current task and voice mode before delegating.');
    const job = await api<BackgroundStatus>('/api/nodsky/live', {
      method: 'POST',
      body: JSON.stringify({
        text,
        background: true,
        model: prefs.geminiModel,
        shareControls: prefs.shareControls,
        customInstructions: prefs.customInstructions,
      }),
    });
    setDraft('');
    setLedger([]);
    showBackground(job);
  }
  async function runLive(text: string) {
    const controller = new AbortController();
    const events = !voiceActiveRef.current ? new AbortController() : null;
    const stopEvents = () => events?.abort();
    controller.signal.addEventListener('abort', stopEvents, { once: true });
    liveAbort.current = controller;
    setLiveWorking(true);
    setStatusLabel('Gemini Live');
    setDraft((current) => (current.trim() === text ? '' : current));
    if (events) void subscribeLiveEvents(events.signal);
    try {
      const result = await api<{
        reply: string;
        actionsRun: number;
        steps?: string[];
        unchanged?: boolean;
        verified?: boolean;
        ledger?: Array<{ index: number; fact: string }>;
        elapsedMs: number;
        model: NodskyGeminiLiveModelId;
      }>('/api/nodsky/live', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          text,
          model: prefs.geminiModel,
          shareControls: prefs.shareControls,
          customInstructions: prefs.customInstructions,
        }),
      });
      if (liveAbort.current === controller) {
        if (Array.isArray(result.ledger)) setLedger(result.ledger);
        setLocalStatus(liveReply(result) + ' (' + result.elapsedMs + ' ms)');
      }
    } catch (cause) {
      if (!controller.signal.aborted && liveAbort.current === controller)
        setLocalError(errorMessage(cause));
    } finally {
      controller.signal.removeEventListener('abort', stopEvents);
      stopEvents();
      if (liveAbort.current === controller) {
        liveAbort.current = null;
        setLiveWorking(false);
        if (!voiceActiveRef.current) setVoiceStateText('');
      }
    }
  }
  async function run() {
    const text = draft.trim();
    if (!text || pending.current || stopping) return;
    pending.current = true;
    setLocalError('');
    setLocalStatus('');
    try {
      if ((prefs.engine === 'gemini-live' || delegated) && /^\/status$/i.test(text)) {
        showBackground(await api<BackgroundStatus>('/api/nodsky/live/task'));
        setDraft('');
        return;
      }
      if ((prefs.engine === 'gemini-live' || delegated) && /^\/stop$/i.test(text)) {
        await stopLive();
        setDraft('');
        return;
      }
      if (delegated) throw new Error('A delegated task is using this Mac. Use /status or Stop.');
      if (prefs.engine === 'gemini-live' && /^\/delegate(?:\s|$)/i.test(text)) {
        await delegateTask(text.replace(/^\/delegate\s*/i, ''));
        return;
      }
      if (!busy && !liveAbort.current) {
        const local = await skyBridge()?.runSkyLocal?.(text);
        if (local?.handled) {
          setStatusLabel('Local fast path');
          if (local.error) setLocalError(local.error);
          else
            setLocalStatus(
              local.message
                ? local.elapsedMs !== undefined
                  ? `${local.message} (${local.elapsedMs} ms)`
                  : local.message
                : 'Done',
            );
          setDraft((current) => (current === draft ? '' : current));
          return;
        }
      }
      if (prefs.engine === 'gemini-live') {
        if ((liveAbort.current || stoppingLive.current) && !(await stopLive())) return;
        if (working && !(await stop())) return;
        void runLive(text);
        return;
      }
      if (!ready) return;
      if ((liveAbort.current || stoppingLive.current) && !(await stopLive())) return;
      if (working && !(await stop())) return;
      const result = await send(text);
      if (result.sent) setDraft((current) => (current === draft ? '' : current));
    } catch (cause) {
      setLocalError(errorMessage(cause));
    } finally {
      pending.current = false;
      input.current?.focus();
    }
  }
  return (
    <section ref={consoleRef} className="sky-console" aria-label="Nodsky">
      <div className={`sky-bar${voiceActive ? ' listening' : ''}`}>
        <div className="sky-brand" title="Drag to move Nodsky">
          <NodAvatar size="sm" state={busy || voiceActive ? 'working' : 'idle'} />
          {voiceActive && <span className="sky-dot" aria-hidden="true" />}
        </div>
        <div className="sky-entry">
          <input
            ref={input}
            autoFocus
            aria-label="Command"
            placeholder={
              delegated
                ? 'Delegated task · /status or /stop'
                : voiceActive
                  ? 'Listening… or type here'
                  : busy
                    ? 'Enter to stop and run…'
                    : prefs.engine === 'gemini-live'
                      ? 'Ask Nodsky or /delegate a task…'
                      : 'Ask Nodsky…'
            }
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void run();
              }
            }}
          />
          {(voiceStateText || busy) && (
            <span className="sky-pill" role="status">
              {voiceStateText || (delegated ? 'Delegated' : 'Working…')}
            </span>
          )}
        </div>
        <div className="sky-actions">
          <Button
            size="icon"
            variant="ghost"
            className={voiceActive ? 'sky-mic-active' : undefined}
            disabled={delegated}
            aria-label={voiceActive ? 'End hands-free voice' : 'Start hands-free voice'}
            title={voiceActive ? 'End hands-free voice' : 'Start hands-free voice'}
            onClick={() => void startVoice()}
          >
            <Mic size={15} />
          </Button>
          {(busy || voiceActive) && (
            <Button
              size="icon"
              variant="ghost"
              aria-label="Stop"
              title="Stop"
              disabled={stopping}
              onClick={() => void (liveWorking || voiceActive || delegated ? stopLive() : stop())}
            >
              <Square size={13} fill="currentColor" />
            </Button>
          )}
          {draft.trim() && (
            <Button
              size="icon"
              aria-label="Run"
              title="Run"
              disabled={!ready && prefs.engine !== 'gemini-live'}
              onClick={() => void run()}
            >
              <ArrowUp size={15} />
            </Button>
          )}
          <Button
            size="icon"
            variant={source === 'screen' ? 'secondary' : 'ghost'}
            aria-label="Browser preview"
            title="Browser preview"
            aria-pressed={source === 'screen'}
            onClick={() => setSource(source === 'screen' ? undefined : 'screen')}
          >
            <Globe size={15} />
          </Button>
          <Button
            size="icon"
            variant={source === 'window' ? 'secondary' : 'ghost'}
            aria-label="App window preview"
            title="App window preview"
            aria-pressed={source === 'window'}
            onClick={() => setSource(source === 'window' ? undefined : 'window')}
          >
            <Monitor size={15} />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Device access and shortcuts"
            title="Device access and shortcuts"
            onClick={() => setSettings(true)}
          >
            <Settings size={15} />
          </Button>
        </div>
      </div>
      {source && (
        <LiveView
          key={source}
          id={id}
          source={source}
          working={busy || voiceActive}
          live={prefs.engine === 'gemini-live'}
        />
      )}
      {showReply && (
        <div className="sky-reply" aria-live="polite">
          <div className="sky-reply-text">
            {activeError ? (
              <p role="alert">{activeError}</p>
            ) : (
              <p>
                <span className="sky-reply-meta">{statusLabel}</span>
                {displayReply}
              </p>
            )}
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="sky-dismiss"
            aria-label="Dismiss"
            title="Dismiss"
            onClick={() => {
              setLocalError('');
              setLocalStatus('');
              setDismissedText(displayReply);
            }}
          >
            <X size={13} />
          </Button>
        </div>
      )}
      <Dialog open={settings} onOpenChange={setSettings}>
        <DialogContent className="sky-settings">
          <DialogTitle>Device access</DialogTitle>
          <p>
            On desktop, use {navigator.platform.includes('Mac') ? '⌘ Option' : 'Ctrl Alt'} Space to
            show Nodsky and {navigator.platform.includes('Mac') ? '⌘ Option' : 'Ctrl Alt'} X to
            stop. Moving your pointer also stops the run.
          </p>
          <div className="sky-prefs">
            <label>
              <span>Engine</span>
              <select
                aria-label="Engine"
                value={prefs.engine}
                onChange={(event) =>
                  void updatePrefs({
                    engine: event.target.value === 'gemini-live' ? 'gemini-live' : 'nod',
                  })
                }
              >
                <option value="nod">Nod model</option>
                <option value="gemini-live">
                  Gemini Live (voice &amp; typed · fast WebSocket)
                </option>
              </select>
            </label>
            {prefs.engine === 'gemini-live' ? (
              <>
                <label>
                  <span>Gemini model</span>
                  <select
                    aria-label="Gemini model"
                    value={prefs.geminiModel}
                    onChange={(event) =>
                      void updatePrefs({
                        geminiModel:
                          event.target.value === 'gemini-3.8-live'
                            ? 'gemini-3.8-live'
                            : 'gemini-4-live',
                      })
                    }
                  >
                    {liveStatus.models.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="sky-model-row">
                  <small>
                    {liveStatus.connected
                      ? 'Google connected via Settings → Models.'
                      : 'Add your Google AI Studio key in Settings → Models → Google to use Gemini Live.'}
                  </small>
                  {!liveStatus.connected && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void skyBridge()?.openSettings?.('models')}
                    >
                      Models
                    </Button>
                  )}
                </div>
                <LiveHistory />
                <BrainGraphView />
                {ledger.length > 0 && (
                  <details className="sky-history">
                    <summary>Verified state ledger ({ledger.length})</summary>
                    <ol>
                      {ledger.map((item) => (
                        <li key={item.index}>
                          <span>#{item.index}</span>
                          <span>{item.fact}</span>
                          <span />
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </>
            ) : (
              <>
                <label>
                  <span>Model</span>
                  <div className="sky-model-row">
                    <select
                      aria-label="Model"
                      disabled={modelSaving || modelRefreshing || visionConnections.length === 0}
                      value={
                        selectedModel
                          ? `${selectedModel.connectionId}\0${selectedModel.modelId}`
                          : ''
                      }
                      onChange={(event) => {
                        const [connectionId, modelId] = event.target.value.split('\0');
                        const connection = visionConnections.find(
                          (item) => item.id === connectionId,
                        );
                        const entry = connection?.models.find((item) => item.id === modelId);
                        if (!connection || !entry) return;
                        const effort: ModelEffort = entry.efforts.includes('low')
                          ? 'low'
                          : entry.efforts[0];
                        const serviceTier =
                          connection.provider === 'openai' ? selectedModel?.serviceTier : undefined;
                        void saveModel({
                          connectionId,
                          modelId,
                          effort,
                          ...(serviceTier ? { serviceTier } : {}),
                        });
                      }}
                    >
                      {visionConnections.length === 0 && <option value="">No vision models</option>}
                      {visionConnections.map((connection) => (
                        <optgroup key={connection.id} label={connection.label}>
                          {connection.models.map((entry) => (
                            <option key={entry.id} value={`${connection.id}\0${entry.id}`}>
                              {entry.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={modelRefreshing || visionConnections.length === 0}
                      onClick={() => void refreshModels()}
                    >
                      {modelRefreshing ? 'Refreshing…' : 'Refresh'}
                    </Button>
                  </div>
                </label>
                {activeModel && selectedModel && (
                  <label>
                    <span>Effort</span>
                    <select
                      aria-label="Effort"
                      disabled={modelSaving}
                      value={
                        activeModel.efforts.includes(selectedModel.effort)
                          ? selectedModel.effort
                          : activeModel.efforts[0]
                      }
                      onChange={(event) =>
                        void saveModel({
                          ...selectedModel,
                          effort: event.target.value as ModelEffort,
                        })
                      }
                    >
                      {activeModel.efforts.map((effort) => (
                        <option key={effort} value={effort}>
                          {effort}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {activeModel && selectedModel && activeConnection?.provider === 'openai' && (
                  <label>
                    <span>Speed</span>
                    <select
                      aria-label="Speed"
                      disabled={modelSaving}
                      value={selectedModel.serviceTier === 'priority' ? 'priority' : ''}
                      onChange={(event) => {
                        const nextTier = event.target.value === 'priority' ? 'priority' : undefined;
                        const { serviceTier: _unused, ...base } = selectedModel;
                        void saveModel(nextTier ? { ...base, serviceTier: nextTier } : base);
                      }}
                    >
                      <option value="">Standard</option>
                      <option value="priority">Fast (higher usage)</option>
                    </select>
                  </label>
                )}
                {modelError && <p role="alert">{modelError}</p>}
              </>
            )}
            <label>
              <span>Pointer tolerance</span>
              <select
                value={prefs.pointerMode}
                onChange={(event) =>
                  void updatePrefs({
                    pointerMode: event.target.value as 'sensitive' | 'standard' | 'controller',
                  })
                }
              >
                <option value="sensitive">Sensitive (5 px)</option>
                <option value="standard">Standard (10 px)</option>
                <option value="controller">Controller (16 px + drift)</option>
              </select>
            </label>
            <label className="sky-toggle">
              <input
                type="checkbox"
                checked={prefs.slowPointer}
                onChange={(event) => void updatePrefs({ slowPointer: event.target.checked })}
              />
              <span>Smooth pointer motion (slower)</span>
            </label>
            <label className="sky-toggle">
              <input
                type="checkbox"
                checked={prefs.shareControls}
                onChange={(event) => void updatePrefs({ shareControls: event.target.checked })}
              />
              <span>Share the filtered accessibility tree with the model</span>
            </label>
            <label>
              <span>Custom instructions</span>
              <textarea
                rows={2}
                value={prefs.customInstructions}
                onChange={(event) => void updatePrefs({ customInstructions: event.target.value })}
              />
            </label>
            {prefs.nativeBackend && <small>Input driver: {prefs.nativeBackend}</small>}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setLocalStatus('');
                setLocalError('');
                setLedger([]);
                void api('/api/nodsky/live/reset', { method: 'POST', body: '{}' }).catch(() => {});
              }}
            >
              New task
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setSettings(false);
                review();
              }}
            >
              History
            </Button>
          </div>
          <ComputerUseSettings />
        </DialogContent>
      </Dialog>
    </section>
  );
}
