import assert from "node:assert/strict";
import test from "node:test";
import { StereoLookaheadLimiter } from "../../../apps/web/src/audio/limiter-worklet.js";

test("browser limiter delays bypass exactly 5 ms and sanitizes non-finite samples", () => {
  const limiter = new StereoLookaheadLimiter(48000);
  const input = new Float32Array(512);
  input[0] = 0.75;
  input[1] = NaN;
  input[2] = Infinity;
  const left = new Float32Array(512), right = new Float32Array(512);
  limiter.process(input, input, left, right, false);
  assert.equal(limiter.latencyFrames, 240);
  assert.equal(left[239], 0);
  assert.equal(left[240], 0.75);
  assert.equal(left[241], 0);
  assert.equal(left[242], 0);
  assert.deepEqual(left, right);
});

test("browser limiter holds the ceiling and uses one gain for both channels", () => {
  const limiter = new StereoLookaheadLimiter(48000);
  const inputL = new Float32Array(4096).fill(2);
  const inputR = new Float32Array(4096).fill(0.5);
  const left = new Float32Array(4096), right = new Float32Array(4096);
  limiter.process(inputL, inputR, left, right, true, -1, 80);
  const ceiling = 10 ** (-1 / 20);
  assert.ok(left.every((sample) => Number.isFinite(sample) && Math.abs(sample) <= ceiling + 1e-6));
  assert.ok(right.every((sample) => Number.isFinite(sample) && Math.abs(sample) <= ceiling + 1e-6));
  assert.ok(Math.abs(left[4095]! / right[4095]! - 4) < 1e-5);
});

test("browser limiter retains sample order across block boundaries and toggles", () => {
  const limiter = new StereoLookaheadLimiter(1000);
  const first = Float32Array.from([0.1, 0.2, 0.3]);
  const second = Float32Array.from([0.4, 0.5, 0.6, 0.7, 0.8]);
  const a = new Float32Array(3), b = new Float32Array(5);
  limiter.process(first, first, a, null, false);
  limiter.process(second, second, b, null, true, 0);
  assert.ok(a.every((x) => x === 0));
  assert.equal(b[0], 0);
  assert.equal(b[1], 0);
  assert.ok(Math.abs(b[2]! - 0.1) < 1e-6);
  assert.ok(Math.abs(b[4]! - 0.3) < 1e-6);
});
