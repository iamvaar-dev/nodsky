class NodskyPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Int16Array(Math.max(1, Math.round(sampleRate / 50)));
    this.offset = 0;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.chunk[this.offset++] = Math.max(-1, Math.min(1, sample)) * 32767;
      if (this.offset === this.chunk.length) {
        this.port.postMessage(this.chunk.buffer.slice(0));
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('nodsky-pcm', NodskyPcmProcessor);
