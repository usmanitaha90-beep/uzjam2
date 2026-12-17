import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import vm from "node:vm";
import { createBackgroundController } from "../background.js";
import { createCaptureController } from "../offscreen.js";
import { audioPacketProblem, isInvokedTab, maximumBufferedBytes, normalizeCode } from "../capture-policy.js";

const root = new URL("../", import.meta.url);
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function backgroundMock(options = {}) {
  const calls = [];
  const stored = {};
  const active = { id: 7, windowId: 2, url: "https://example.test/music", title: "Actual source" };
  let contexts = options.missingDocument ? [] : [{}];
  const api = {
    runtime: {
      id: "test-extension",
      getURL: (path) => "chrome-extension://test-extension/" + path,
      getContexts: async () => contexts,
      sendMessage: async (message) => { calls.push(message); return { ok: true }; }
    },
    tabs: { query: async () => [active] },
    tabCapture: { getMediaStreamId: async (target) => { calls.push({ capture: target }); return "one-use-id"; } },
    offscreen: { createDocument: async () => { if (options.documentReady) await options.documentReady.promise; contexts = [{}]; } },
    action: { setBadgeText: async (value) => calls.push(value), setBadgeBackgroundColor: async () => {} },
    storage: { session: { set: async (value) => { Object.assign(stored, value); calls.push(value); }, get: async () => stored } }
  };
  const controller = createBackgroundController(api, () => "session-1");
  const message = { type: "START_CAPTURE", tabId: 7, windowId: 2, pairingCode: "AABBCCDDEE", tabTitle: "Untrusted title" };
  return { api, calls, active, controller, message };
}

function captureMock(options = {}) {
  const sockets = [];
  const contexts = [];
  const statuses = [];
  const nodes = [];
  const intervals = new Set();
  let clock = 1000;
  class Track extends EventTarget {
    constructor() { super(); this.readyState = "live"; this.stopped = false; }
    getSettings() { return { channelCount: 2 }; }
    stop() { this.stopped = true; this.readyState = "ended"; }
  }
  const track = new Track();
  const tracks = [track];
  let mediaCalls = 0;
  const stream = { getAudioTracks: () => options.noAudio ? [] : [track], getTracks: () => [track] };
  class Node {
    constructor() { this.disconnected = false; }
    connect(next) { this.next = next; return next; }
    disconnect() { this.disconnected = true; }
  }
  class Context {
    constructor() {
      this.sampleRate = 48000;
      this.currentTime = 1;
      this.destination = new Node();
      this.audioWorklet = { addModule: async () => {} };
      contexts.push(this);
    }
    createMediaStreamSource() { return new Node(); }
    createGain() { const node = new Node(); node.gain = { value: 1 }; this.gainNode = node; return node; }
    async resume() { this.resumed = true; }
    async close() { this.closed = true; }
  }
  class Worklet extends Node {
    constructor() { super(); this.port = { onmessage: null }; nodes.push(this); }
  }
  class Socket extends EventTarget {
    static OPEN = 1;
    constructor(url) {
      super();
      this.url = url;
      this.readyState = 0;
      this.bufferedAmount = 0;
      this.sent = [];
      sockets.push(this);
      queueMicrotask(() => {
        if (this.readyState === 3) return;
        this.readyState = Socket.OPEN;
        this.dispatchEvent(new Event("open"));
      });
    }
    send(data) {
      this.sent.push(data);
      if (typeof data === "string") {
        const message = JSON.parse(data);
        if (message.type === "hello" && options.ready !== false) queueMicrotask(() => this.message({ type: "ready", protocol: 1 }));
        if (message.type === "ping" && options.pong !== false) queueMicrotask(() => this.message({ type: "pong", id: message.id }));
      }
    }
    message(value) {
      const event = new Event("message");
      event.data = JSON.stringify(value);
      this.dispatchEvent(event);
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.dispatchEvent(new Event("close"));
    }
  }
  const env = {
    api: { runtime: { sendMessage: async (message) => { statuses.push(message); } } },
    mediaDevices: { getUserMedia: async () => {
      if (options.mediaReady) return options.mediaReady.promise;
      if (mediaCalls++ === 0) return stream;
      const nextTrack = new Track();
      tracks.push(nextTrack);
      return { getAudioTracks: () => [nextTrack], getTracks: () => [nextTrack] };
    } },
    AudioContext: Context, WorkletNode: Worklet, Socket,
    setInterval: (callback) => { intervals.add(callback); return callback; },
    clearInterval: (callback) => intervals.delete(callback),
    now: () => clock
  };
  const controller = createCaptureController(env);
  return {
    controller, track, tracks, stream, sockets, contexts, statuses, nodes,
    start: () => controller.start({ sessionId: "capture-1", streamId: "stream-id", pairingCode: "AABBCCDDEE", tabTitle: "Music" }),
    packet: (contextTime = 1) => ({ data: new Float32Array(1024).buffer, contextTime }),
    tick: async (ms) => { clock += ms; for (const callback of [...intervals]) callback(); await flush(); },
    get intervalCount() { return intervals.size; }
  };
}

describe("Chrome capture permission boundary", () => {
  it("declares the module worker, explicit activeTab grant and valid loopback pattern", async () => {
    const manifest = JSON.parse(await readFile(new URL("manifest.json", root), "utf8"));
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.background.type, "module");
    assert.ok(Number(manifest.minimum_chrome_version) >= 116);
    assert.deepEqual([...manifest.permissions].sort(), ["activeTab", "offscreen", "storage", "tabCapture", "tabs"].sort());
    assert.deepEqual(manifest.host_permissions, ["http://127.0.0.1/*"]);
  });

  it("only connects the invoked tab, including its window", () => {
    const invoked = { id: 4, windowId: 1 };
    assert.equal(isInvokedTab({ id: 4, windowId: 1 }, invoked), true);
    assert.equal(isInvokedTab({ id: 5, windowId: 1 }, invoked), false);
    assert.equal(isInvokedTab({ id: 4, windowId: 2 }, invoked), false);
  });

  it("uses the verified active tab title and one-use capture ID", async () => {
    const mock = backgroundMock();
    assert.deepEqual(await mock.controller.start(mock.message), { ok: true });
    assert.deepEqual(mock.calls.find((call) => call.capture), { capture: { targetTabId: 7 } });
    const forwarded = mock.calls.find((call) => call.target === "offscreen" && call.type === "START_CAPTURE");
    assert.equal(forwarded.tabTitle, "Actual source");
    assert.equal(forwarded.sessionId, "session-1");
  });

  it("rejects another listed tab before calling tabCapture", async () => {
    const mock = backgroundMock();
    await assert.rejects(mock.controller.start({ ...mock.message, tabId: 99 }), /Open the music tab/);
    assert.equal(mock.calls.some((call) => call.capture), false);
  });

  it("does not accept capture commands from unrelated extension frames", () => {
    const mock = backgroundMock();
    assert.equal(mock.controller.onMessage(mock.message, { id: "other-extension", url: "chrome-extension://test-extension/popup.html" }, () => {}), false);
    assert.equal(mock.controller.onMessage(mock.message, { id: "test-extension", url: "https://example.test" }, () => {}), false);
  });

  it("Stop cancels startup while the offscreen document is being created", async () => {
    const documentReady = deferred();
    const mock = backgroundMock({ missingDocument: true, documentReady });
    const starting = mock.controller.start(mock.message);
    await flush();
    const stopping = mock.controller.stop();
    documentReady.resolve();
    assert.deepEqual(await starting, { ok: false, cancelled: true });
    await stopping;
    assert.equal(mock.calls.some((call) => call.capture), false);
    assert.equal(mock.calls.some((call) => call.type === "START_CAPTURE"), false);
  });

  it("ignores stale offscreen status after Stop", async () => {
    const mock = backgroundMock();
    await mock.controller.start(mock.message);
    await mock.controller.stop();
    const count = mock.calls.length;
    mock.controller.onMessage({ type: "CAPTURE_STATUS", sessionId: "session-1", status: { state: "streaming" } }, {
      id: "test-extension", url: "chrome-extension://test-extension/offscreen.html"
    }, () => {});
    await flush();
    assert.equal(mock.calls.length, count);
  });

  it("restores the known capture session after an MV3 worker restart", async () => {
    const mock = backgroundMock();
    await mock.controller.start(mock.message);
    const restarted = createBackgroundController(mock.api);
    restarted.onMessage({ type: "CAPTURE_STATUS", sessionId: "session-1", status: { state: "streaming" } }, {
      id: "test-extension", url: "chrome-extension://test-extension/offscreen.html"
    }, () => {});
    await flush();
    assert.equal(mock.calls.at(-1).captureStatus.state, "streaming");
    assert.equal(mock.calls.at(-1).captureStatus.sessionId, "session-1");
  });
});

describe("Bounded PCM transport", () => {
  it("normalizes the desktop pairing code consistently", () => {
    assert.equal(normalizeCode("aa-bb 01 cc dd"), "AABB01CCDD");
  });

  it("limits queued audio to a quarter-second at the actual sample rate", () => {
    assert.equal(maximumBufferedBytes(48000), 96000);
    const packet = { data: new Float32Array(1024).buffer, contextTime: 1 };
    assert.equal(audioPacketProblem({ bufferedAmount: 0 }, packet, 1.01, 48000), null);
    assert.match(audioPacketProblem({ bufferedAmount: 96000 }, packet, 1.01, 48000), /fell behind/);
    assert.match(audioPacketProblem({ bufferedAmount: 0 }, packet, 1.31, 48000), /fell behind/);
  });

  it("forwards stereo PCM without monitoring the dry signal", async () => {
    const mock = captureMock();
    assert.deepEqual(await mock.start(), { ok: true });
    mock.nodes[0].port.onmessage({ data: mock.packet() });
    assert.ok(mock.sockets[0].sent.some((value) => value instanceof ArrayBuffer));
    assert.equal(mock.contexts[0].gainNode.gain.value, 0);
    assert.equal(mock.statuses.at(-1).status.state, "streaming");
    await mock.controller.stop();
    assert.equal(mock.track.stopped, true);
    assert.equal(mock.contexts[0].closed, true);
    assert.equal(mock.intervalCount, 0);
  });

  it("stops instead of queueing delayed audio when the bridge falls behind", async () => {
    const mock = captureMock();
    await mock.start();
    mock.sockets[0].bufferedAmount = 96000;
    mock.nodes[0].port.onmessage({ data: mock.packet() });
    await flush();
    assert.equal(mock.track.stopped, true);
    assert.equal(mock.sockets[0].readyState, 3);
    assert.equal(mock.statuses.at(-1).status.state, "error");
    assert.equal(mock.sockets[0].sent.some((value) => value instanceof ArrayBuffer), false);
  });

  it("stops stalled connections when heartbeat acknowledgements cease", async () => {
    const mock = captureMock({ pong: false });
    await mock.start();
    await mock.tick(5000);
    assert.equal(mock.track.stopped, true);
    assert.match(mock.statuses.at(-1).status.message, /stopped responding/);
  });

  it("keeps responsive connections alive across multiple heartbeat periods", async () => {
    const mock = captureMock();
    await mock.start();
    for (let i = 0; i < 6; i++) await mock.tick(1000);
    assert.equal(mock.track.stopped, false);
    assert.equal(mock.statuses.at(-1).status.state, "streaming");
    await mock.controller.stop();
  });

  it("drops PCM during exact-DAC recovery and resumes only after ready", async () => {
    const mock = captureMock();
    await mock.start();
    const socket = mock.sockets[0];
    socket.message({ type: "waiting", message: "Waiting for DAC" });
    mock.nodes[0].port.onmessage({ data: mock.packet() });
    assert.equal(socket.sent.some((value) => value instanceof ArrayBuffer), false);
    assert.equal(mock.statuses.at(-1).status.state, "connecting");
    socket.message({ type: "ready", protocol: 1 });
    mock.nodes[0].port.onmessage({ data: mock.packet() });
    assert.equal(socket.sent.some((value) => value instanceof ArrayBuffer), true);
    await mock.controller.stop();
  });

  it("releases a stream that resolves after startup was cancelled", async () => {
    const mediaReady = deferred();
    const mock = captureMock({ mediaReady });
    const starting = mock.start();
    await flush();
    await mock.controller.stop();
    mediaReady.resolve(mock.stream);
    assert.deepEqual(await starting, { ok: false, cancelled: true });
    assert.equal(mock.track.stopped, true);
    assert.equal(mock.sockets.length, 0);
  });

  it("cancels and closes a provisional bridge handshake immediately", async () => {
    const mock = captureMock({ ready: false });
    const starting = mock.start();
    await flush();
    await mock.controller.stop();
    assert.deepEqual(await starting, { ok: false, cancelled: true });
    assert.equal(mock.sockets[0].readyState, 3);
    assert.equal(mock.track.stopped, true);
    assert.equal(mock.contexts[0].closed, true);
  });

  it("releases resources when Chrome returns no audio track", async () => {
    const mock = captureMock({ noAudio: true });
    const result = await mock.start();
    assert.equal(result.ok, false);
    assert.match(result.error, /live tab audio track/);
    assert.equal(mock.track.stopped, true);
    assert.equal(mock.sockets.length, 0);
  });

  it("old stream-ended callbacks cannot stop a replacement session", async () => {
    const mock = captureMock();
    await mock.start();
    const previousTrack = mock.track;
    await mock.controller.start({ sessionId: "capture-2", streamId: "new-id", pairingCode: "AABBCCDDEE", tabTitle: "Other music" });
    previousTrack.dispatchEvent(new Event("ended"));
    await flush();
    assert.equal(mock.tracks[1].stopped, false);
    assert.equal(mock.statuses.at(-1).status.state, "streaming");
    const before = mock.statuses.length;
    mock.sockets[0].message({ type: "error", message: "Old socket failure" });
    await flush();
    assert.equal(mock.statuses.length, before);
    await mock.controller.stop();
  });
});

describe("PCM audio worklet", () => {
  it("emits fixed 512-frame stereo packets with timestamps and silent local output", async () => {
    let Processor;
    const messages = [];
    const scope = {
      AudioWorkletProcessor: class { constructor() { this.port = { postMessage: (message) => messages.push(message) }; } },
      registerProcessor: (_name, constructor) => { Processor = constructor; },
      Float32Array, Number, sampleRate: 48000, currentTime: 1
    };
    vm.runInNewContext(await readFile(new URL("pcm-worklet.js", root), "utf8"), scope);
    const processor = new Processor();
    for (let i = 0; i < 4; i++) {
      const output = [new Float32Array(128).fill(1), new Float32Array(128).fill(1)];
      processor.process([[new Float32Array(128).fill(0.25)]], [output]);
      assert.ok(output.every((channel) => channel.every((sample) => sample === 0)));
    }
    assert.equal(messages.length, 1);
    assert.equal(messages[0].data.byteLength, 512 * 2 * 4);
    assert.ok(new Float32Array(messages[0].data).every((sample) => sample === 0.25));
    assert.ok(Number.isFinite(messages[0].contextTime));
  });
});
