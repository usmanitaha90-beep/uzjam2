class UzjamPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetFrames = 512;
    this.packet = new Float32Array(this.targetFrames * 2);
    this.frameCount = 0;
  }

  process(inputs, outputs) {
    for (const channel of outputs[0] || []) channel.fill(0);
    const input = inputs[0];
    if (!input?.length || !input[0]) return true;
    const left = input[0];
    const right = input[1] || left;
    for (let frame = 0; frame < left.length; frame += 1) {
      const l = left[frame] || 0;
      const r = right[frame] || 0;
      this.packet[this.frameCount * 2] = Number.isFinite(l) ? l : 0;
      this.packet[this.frameCount * 2 + 1] = Number.isFinite(r) ? r : 0;
      this.frameCount += 1;
      if (this.frameCount === this.targetFrames) {
        const data = this.packet.buffer;
        this.port.postMessage({ type: "pcm", data, contextTime: currentTime + frame / sampleRate }, [data]);
        this.packet = new Float32Array(this.targetFrames * 2);
        this.frameCount = 0;
      }
    }
    return true;
  }
}

registerProcessor("uzjam-pcm-capture", UzjamPcmCapture);
