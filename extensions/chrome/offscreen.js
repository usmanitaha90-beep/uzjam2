import { audioPacketProblem, normalizeCode } from "./capture-policy.js";

const CANCELLED = "Capture cancelled.";

export function createCaptureController(env) {
  const { api, mediaDevices, AudioContext, WorkletNode, Socket } = env;
  const setTimer = env.setTimeout || setTimeout;
  const clearTimer = env.clearTimeout || clearTimeout;
  const setRepeating = env.setInterval || setInterval;
  const clearRepeating = env.clearInterval || clearInterval;
  const now = env.now || Date.now;
  let capture = null;
  let generation = 0;

  function isCurrent(current) { return capture === current && current.generation === generation; }
  function publish(current, status) {
    if (!isCurrent(current)) return;
    api.runtime.sendMessage({ type: "CAPTURE_STATUS", sessionId: current.sessionId, status: { ...status, sessionId: current.sessionId } }).catch(() => {});
  }

  async function dispose(current, notifyDesktop) {
    if (!current) return;
    current.cancel?.();
    clearRepeating(current.heartbeat);
    if (current.socket?.readyState === Socket.OPEN && notifyDesktop) {
      try { current.socket.send(JSON.stringify({ type: "stopped" })); } catch (_error) {}
    }
    if (current.node) current.node.port.onmessage = null;
    for (const node of [current.source, current.node, current.silentGain]) {
      try { node?.disconnect(); } catch (_error) {}
    }
    current.stream?.getTracks().forEach((track) => track.stop());
    try { current.socket?.close(); } catch (_error) {}
    try { await current.context?.close(); } catch (_error) {}
  }

  async function stop(notifyDesktop = true, expected = capture, status = { state: "idle" }) {
    if (expected && !isCurrent(expected)) return;
    const current = capture;
    if (current) publish(current, status);
    capture = null;
    ++generation;
    await dispose(current, notifyDesktop);
  }

  async function fail(current, error) {
    if (!isCurrent(current)) return;
    await stop(true, current, { state: "error", message: error.message || String(error) });
  }

  async function connectBridge(current, hello) {
    let lastError;
    for (let port = 39847; port <= 39857; port += 1) {
      if (!isCurrent(current)) throw new Error(CANCELLED);
      try {
        return await new Promise((resolve, reject) => {
          const socket = new Socket(`ws://127.0.0.1:${port}/uzjam-tab-audio`);
          current.socket = socket;
          socket.binaryType = "arraybuffer";
          let settled = false;
          const finish = (error) => {
            if (settled) return;
            settled = true;
            clearTimer(timeout);
            current.cancel = null;
            socket.removeEventListener("open", onOpen);
            socket.removeEventListener("message", onMessage);
            socket.removeEventListener("error", onError);
            socket.removeEventListener("close", onClose);
            if (error) {
              try { socket.close(); } catch (_error) {}
              reject(error);
            } else resolve(socket);
          };
          const onOpen = () => {
            if (!isCurrent(current)) return finish(new Error(CANCELLED));
            socket.send(JSON.stringify(hello));
          };
          const onMessage = (event) => {
            if (typeof event.data !== "string") return;
            let message;
            try { message = JSON.parse(event.data); } catch (_error) { return; }
            if (message.type === "ready" && message.protocol === 1) finish();
            else if (message.type === "error") finish(new Error(message.message || "UZjam rejected the connection."));
          };
          const onError = () => finish(new Error("UZjam is not listening on this port."));
          const onClose = () => finish(new Error("UZjam closed the connection before it was ready."));
          const timeout = setTimer(() => finish(new Error("Timed out while connecting to UZjam.")), 700);
          current.cancel = () => finish(new Error(CANCELLED));
          socket.addEventListener("open", onOpen);
          socket.addEventListener("message", onMessage);
          socket.addEventListener("error", onError);
          socket.addEventListener("close", onClose);
        });
      } catch (error) {
        lastError = error;
        if (!isCurrent(current)) throw new Error(CANCELLED);
      }
    }
    throw lastError || new Error("Open the UZjam desktop app, then try again.");
  }

  async function start(message) {
    const previous = capture;
    const current = { generation: ++generation, sessionId: message.sessionId, waiting: false, lastPong: now(), pingId: 0, lastPongId: 0 };
    capture = current;
    await dispose(previous, true);
    if (!isCurrent(current)) return { ok: false, cancelled: true };
    const pairingCode = normalizeCode(message.pairingCode);
    try {
      if (pairingCode.length !== 10) throw new Error("Enter the 10-character pairing code shown in UZjam.");
      publish(current, { state: "connecting", tabTitle: message.tabTitle });
      const stream = await mediaDevices.getUserMedia({
        audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: message.streamId } },
        video: false
      });
      if (!isCurrent(current)) {
        stream.getTracks().forEach((track) => track.stop());
        return { ok: false, cancelled: true };
      }
      current.stream = stream;
      const audioTrack = stream.getAudioTracks()[0];
      if (!audioTrack || audioTrack.readyState === "ended") throw new Error("Chrome did not provide a live tab audio track.");
      const context = new AudioContext({ latencyHint: "interactive" });
      current.context = context;
      const settings = audioTrack.getSettings?.() || {};
      const channels = Math.max(1, Math.min(2, Number(settings.channelCount) || 2));
      const hello = {
        type: "hello", protocol: 1, pairingCode, sampleRateHz: context.sampleRate, channels: 2,
        tabTitle: String(message.tabTitle || "Chrome tab").slice(0, 120), browser: "Google Chrome"
      };
      const socket = await connectBridge(current, hello);
      if (!isCurrent(current)) return { ok: false, cancelled: true };
      await context.audioWorklet.addModule("pcm-worklet.js");
      if (!isCurrent(current)) return { ok: false, cancelled: true };
      const source = context.createMediaStreamSource(stream);
      const node = new WorkletNode(context, "uzjam-pcm-capture", {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
        channelCount: channels, channelCountMode: "explicit"
      });
      const silentGain = context.createGain();
      silentGain.gain.value = 0;
      Object.assign(current, { source, node, silentGain, lastPong: now() });
      node.port.onmessage = (event) => {
        if (!isCurrent(current) || current.waiting) return;
        if (socket.readyState !== Socket.OPEN) return void fail(current, new Error("The UZjam desktop connection closed."));
        const problem = audioPacketProblem(socket, event.data, context.currentTime, context.sampleRate);
        if (problem) return void fail(current, new Error(problem));
        try { socket.send(event.data.data); } catch (error) { void fail(current, error); }
      };
      source.connect(node);
      node.connect(silentGain).connect(context.destination);
      audioTrack.addEventListener("ended", () => {
        if (isCurrent(current)) void stop(false, current, { state: "idle", message: "The shared tab stopped." });
      }, { once: true });
      socket.addEventListener("message", (event) => {
        if (!isCurrent(current) || typeof event.data !== "string") return;
        let control;
        try { control = JSON.parse(event.data); } catch (_error) { return; }
        if (control.type === "pong" && Number.isInteger(control.id) && control.id > current.lastPongId && control.id <= current.pingId) {
          current.lastPongId = control.id;
          current.lastPong = now();
        }
        else if (control.type === "stop") void stop(false, current);
        else if (control.type === "error") void fail(current, new Error(control.message || "UZjam rejected the audio stream."));
        else if (control.type === "waiting") {
          if (!current.waiting) current.waitingSince = now();
          current.waiting = true;
          publish(current, { state: "connecting", tabTitle: hello.tabTitle, message: control.message || "Waiting for the listening output…" });
        } else if (control.type === "ready" && control.protocol === 1) {
          current.waiting = false;
          current.lastPong = now();
          publish(current, { state: "streaming", tabTitle: hello.tabTitle, sampleRateHz: context.sampleRate });
        }
      });
      socket.addEventListener("close", () => { if (isCurrent(current)) void fail(current, new Error("The UZjam desktop connection closed. Connect again.")); });
      socket.addEventListener("error", () => { if (isCurrent(current)) void fail(current, new Error("The UZjam desktop connection failed. Connect again.")); });
      current.heartbeat = setRepeating(() => {
        if (!isCurrent(current)) return;
        if (now() - current.lastPong > 4000) return void fail(current, new Error("UZjam stopped responding. Audio was stopped; connect again."));
        if (current.waiting && now() - current.waitingSince > 15000) return void fail(current, new Error("The listening output did not reconnect. Check the DAC in UZjam, then connect again."));
        if (socket.bufferedAmount > context.sampleRate * 2 * 4 * 0.25) return void fail(current, new Error("The desktop connection fell behind. Connect again."));
        try { socket.send(JSON.stringify({ type: "ping", id: ++current.pingId })); } catch (error) { void fail(current, error); }
      }, 1000);
      await context.resume();
      if (!isCurrent(current)) return { ok: false, cancelled: true };
      publish(current, { state: "streaming", tabTitle: hello.tabTitle, sampleRateHz: context.sampleRate });
      return { ok: true };
    } catch (error) {
      if (!isCurrent(current)) return { ok: false, cancelled: true };
      await fail(current, error);
      return { ok: false, error: error.message || String(error) };
    }
  }

  return { start, stop };
}

if (globalThis.chrome?.runtime?.onMessage) {
  const controller = createCaptureController({
    api: chrome, mediaDevices: navigator.mediaDevices, AudioContext,
    WorkletNode: AudioWorkletNode, Socket: WebSocket
  });
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.target !== "offscreen" || sender?.id !== chrome.runtime.id) return false;
    if (message.type === "START_CAPTURE") {
      controller.start(message).then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
      return true;
    }
    if (message.type === "STOP_CAPTURE") {
      controller.stop().then(() => sendResponse({ ok: true })).catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
      return true;
    }
    return false;
  });
}
