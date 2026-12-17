export function normalizeCode(value) {
  return String(value || "").replace(/[^a-f0-9]/gi, "").toUpperCase().slice(0, 10);
}

export function canCaptureUrl(value) {
  return /^(https?|file):/i.test(String(value || ""));
}

// Listing or activating another tab does not grant Chrome's capture permission.
export function isInvokedTab(target, invoked) {
  return !!target && !!invoked && target.id === invoked.id && target.windowId === invoked.windowId;
}

export function maximumBufferedBytes(sampleRateHz) {
  return Math.ceil(Math.max(8000, Number(sampleRateHz) || 48000) * 2 * 4 * 0.25);
}

export function audioPacketProblem(socket, packet, contextTime, sampleRateHz) {
  if (!(packet?.data instanceof ArrayBuffer) || !packet.data.byteLength || packet.data.byteLength % 8 !== 0) {
    return "Chrome produced an invalid audio packet.";
  }
  if (socket.bufferedAmount + packet.data.byteLength > maximumBufferedBytes(sampleRateHz)) {
    return "The desktop connection fell behind. Audio was stopped to avoid delayed playback. Connect again.";
  }
  if (!Number.isFinite(packet.contextTime) || contextTime - packet.contextTime > 0.3) {
    return "Chrome audio fell behind. Audio was stopped to avoid delayed playback. Connect again.";
  }
  return null;
}
