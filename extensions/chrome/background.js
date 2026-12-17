import { canCaptureUrl, normalizeCode } from "./capture-policy.js";

const OFFSCREEN_PATH = "offscreen.html";

export function createBackgroundController(api, newSessionId = () => crypto.randomUUID()) {
  let generation = 0;
  let sessionId = null;
  let creatingDocument = null;
  let badgeQueue = Promise.resolve();
  const offscreenUrl = api.runtime.getURL(OFFSCREEN_PATH);
  const popupUrl = api.runtime.getURL("popup.html");

  async function contexts() {
    return api.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [offscreenUrl] });
  }

  async function ensureOffscreenDocument() {
    if (creatingDocument) return creatingDocument;
    creatingDocument = (async () => {
      if ((await contexts()).length) return;
      await api.offscreen.createDocument({
        url: OFFSCREEN_PATH,
        reasons: ["USER_MEDIA"],
        justification: "Capture the Chrome tab where the user invokes UZjam and send audio to the local desktop app."
      });
    })();
    try { await creatingDocument; } finally { creatingDocument = null; }
  }

  function updateBadge(status) {
    // Storage and badge updates finish in publication order, even if Chrome's
    // individual API promises resolve at different speeds.
    badgeQueue = badgeQueue.catch(() => {}).then(async () => {
      const live = status?.state === "streaming";
      const attention = status?.state === "error";
      await api.action.setBadgeText({ text: live ? "EQ" : attention ? "!" : "" });
      if (live || attention) await api.action.setBadgeBackgroundColor({ color: live ? "#6545EE" : "#D85872" });
      await api.storage.session.set({ captureStatus: status || { state: "idle" } });
    });
    return badgeQueue;
  }

  function fromPage(sender, url) {
    return sender?.id === api.runtime.id && sender.url === url;
  }

  async function receiveStatus(message) {
    // MV3 can suspend the worker while the offscreen audio document survives.
    // Recover only the last known session, never a session cancelled by Stop.
    if (!sessionId && generation === 0 && api.storage.session.get) {
      const saved = await api.storage.session.get("captureStatus");
      if (!sessionId && generation === 0) sessionId = saved.captureStatus?.sessionId || null;
    }
    if (message.sessionId !== sessionId) return;
    await updateBadge({ ...message.status, sessionId });
  }

  async function start(message) {
    const request = ++generation;
    const currentSession = newSessionId();
    sessionId = currentSession;
    const pairingCode = normalizeCode(message.pairingCode);
    if (pairingCode.length !== 10) throw new Error("Enter the 10-character code shown in UZjam.");
    // Never accept another tab's ID from a list as an implicit capture grant.
    const activeTabs = await api.tabs.query({ active: true, lastFocusedWindow: true });
    const target = activeTabs[0];
    if (!target || target.id !== message.tabId || target.windowId !== message.windowId || !canCaptureUrl(target.url)) {
      throw new Error("Open the music tab, then click the UZjam extension there to connect it.");
    }
    await ensureOffscreenDocument();
    if (request !== generation) return { ok: false, cancelled: true };
    await api.runtime.sendMessage({ target: "offscreen", type: "STOP_CAPTURE" });
    if (request !== generation) return { ok: false, cancelled: true };
    const checked = (await api.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (!checked || checked.id !== target.id || checked.windowId !== target.windowId) {
      throw new Error("The active tab changed. Click UZjam on the music tab and try again.");
    }
    const streamId = await api.tabCapture.getMediaStreamId({ targetTabId: target.id });
    if (request !== generation) return { ok: false, cancelled: true };
    await updateBadge({ state: "connecting", tabTitle: target.title, sessionId: currentSession });
    const response = await api.runtime.sendMessage({
      target: "offscreen", type: "START_CAPTURE", sessionId: currentSession,
      streamId, pairingCode, tabTitle: target.title || "Chrome tab"
    });
    if (request !== generation) return { ok: false, cancelled: true };
    return response || { ok: false, error: "The audio capture did not start." };
  }

  async function stop() {
    ++generation;
    sessionId = null;
    if (creatingDocument) await creatingDocument;
    if ((await contexts()).length) await api.runtime.sendMessage({ target: "offscreen", type: "STOP_CAPTURE" });
    await updateBadge({ state: "idle" });
    return { ok: true };
  }

  function onMessage(message, sender, sendResponse) {
    if (!message || message.target === "offscreen") return false;
    if (message.type === "CAPTURE_STATUS") {
      if (!fromPage(sender, offscreenUrl)) return false;
      receiveStatus(message).catch(() => {});
      return false;
    }
    if (!fromPage(sender, popupUrl)) return false;
    if (message.type === "START_CAPTURE") {
      const request = generation + 1;
      start(message).then(sendResponse).catch(async (error) => {
        const text = error.message || String(error);
        if (request === generation) await updateBadge({ state: "error", message: text });
        sendResponse({ ok: false, error: text });
      });
      return true;
    }
    if (message.type === "STOP_CAPTURE") {
      stop().then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
      return true;
    }
    return false;
  }

  return { onMessage, start, stop, updateBadge };
}

if (globalThis.chrome?.runtime?.onMessage) {
  const controller = createBackgroundController(chrome);
  chrome.runtime.onMessage.addListener(controller.onMessage);
  chrome.runtime.onInstalled.addListener(() => controller.updateBadge({ state: "idle" }).catch(() => {}));
}
