/**
 * Stereo-linked 5 ms look-ahead limiter. This is a practical 4x cubic peak
 * detector with a hard sample ceiling, not an ITU/EBU-certified true-peak meter.
 * The delay stays constant while bypassed so toggling does not skip audio.
 */
export class StereoLookaheadLimiter {
  constructor(sampleRateHz) {
    if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 40) throw new RangeError("Invalid sample rate");
    this.sampleRateHz = sampleRateHz;
    this.latencyFrames = Math.max(1, Math.round(sampleRateHz * 0.005));
    this.delayLeft = new Float32Array(this.latencyFrames);
    this.delayRight = new Float32Array(this.latencyFrames);
    this.delayIndex = 0;
    this.index = 0;
    this.capacity = this.latencyFrames + 4;
    this.peakIndices = new Float64Array(this.capacity);
    this.peaks = new Float64Array(this.capacity);
    this.head = 0;
    this.count = 0;
    this.historyLeft = new Float64Array(4);
    this.historyRight = new Float64Array(4);
    this.gain = 1;
  }

  detect(history, value) {
    history[0] = history[1]; history[1] = history[2]; history[2] = history[3]; history[3] = value;
    const p0 = history[0], p1 = history[1], p2 = history[2], p3 = history[3];
    let peak = Math.max(Math.abs(p1), Math.abs(p2), Math.abs(value));
    for (let phase = 1; phase < 4; phase += 1) {
      const t = phase / 4;
      const interpolated = 0.5 * (2 * p1 + (-p0 + p2) * t +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t +
        (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
      peak = Math.max(peak, Math.abs(interpolated));
    }
    return peak;
  }

  process(leftInput, rightInput, leftOutput, rightOutput, enabled, ceilingDb = -1, releaseMs = 80) {
    const ceiling = 10 ** (Math.min(0, Math.max(-60, Number.isFinite(ceilingDb) ? ceilingDb : -1)) / 20);
    const safeReleaseMs = Number.isFinite(releaseMs) ? Math.max(1, Math.min(1000, releaseMs)) : 80;
    const release = Math.exp(-1 / (this.sampleRateHz * safeReleaseMs / 1000));
    for (let i = 0; i < leftOutput.length; i += 1) {
      const left = leftInput && Number.isFinite(leftInput[i]) ? leftInput[i] : 0;
      const right = rightInput && Number.isFinite(rightInput[i]) ? rightInput[i] : left;
      const peak = Math.max(this.detect(this.historyLeft, left), this.detect(this.historyRight, right));
      const earliest = this.index - this.latencyFrames;
      while (this.count && this.peakIndices[this.head] < earliest) {
        this.head = (this.head + 1) % this.capacity;
        this.count -= 1;
      }
      while (this.count && this.peaks[(this.head + this.count - 1) % this.capacity] <= peak) this.count -= 1;
      const tail = (this.head + this.count) % this.capacity;
      this.peaks[tail] = peak;
      this.peakIndices[tail] = this.index;
      this.count += 1;
      const target = this.peaks[this.head] > ceiling ? ceiling / this.peaks[this.head] : 1;
      this.gain = !enabled ? 1 : target < this.gain ? target : release * this.gain + (1 - release) * target;
      const delayedLeft = this.delayLeft[this.delayIndex];
      const delayedRight = this.delayRight[this.delayIndex];
      this.delayLeft[this.delayIndex] = left;
      this.delayRight[this.delayIndex] = right;
      this.delayIndex = (this.delayIndex + 1) % this.latencyFrames;
      this.index += 1;
      const resultLeft = delayedLeft * this.gain;
      const resultRight = delayedRight * this.gain;
      leftOutput[i] = enabled ? Math.min(ceiling, Math.max(-ceiling, resultLeft)) : resultLeft;
      if (rightOutput && rightOutput !== leftOutput) rightOutput[i] = enabled ? Math.min(ceiling, Math.max(-ceiling, resultRight)) : resultRight;
    }
  }
}

if (typeof registerProcessor === "function" && typeof AudioWorkletProcessor !== "undefined") {
  class UzjamLookaheadLimiterProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [
        { name: "enabled", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
        { name: "ceilingDb", defaultValue: -1, minValue: -60, maxValue: 0, automationRate: "k-rate" },
        { name: "releaseMs", defaultValue: 80, minValue: 1, maxValue: 1000, automationRate: "k-rate" },
      ];
    }
    constructor() {
      super();
      this.limiter = new StereoLookaheadLimiter(sampleRate);
    }
    process(inputs, outputs, parameters) {
      const input = inputs[0];
      const output = outputs[0];
      if (!output || !output[0]) return true;
      this.limiter.process(input && input[0], input && (input[1] || input[0]), output[0], output[1],
        parameters.enabled[0] >= 0.5, parameters.ceilingDb[0], parameters.releaseMs[0]);
      return true;
    }
  }
  registerProcessor("uzjam-lookahead-limiter", UzjamLookaheadLimiterProcessor);
}
