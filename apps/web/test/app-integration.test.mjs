import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";
import { migrateCurrentV2State } from "@uzjam/contract";
import {
  BrowserUzjamEngineClient, effectiveFilterFrequencyHz, parseUzjamPresetFile,
  serializeUzjamPresetFile, uzjamPresetFilename, validateAndCloneProfile
} from "@uzjam/engine-client";
import {
  APP_STATE_SCHEMA_VERSION, clearPersistedState, createSettingsBackup,
  loadPersistedState, readSettingsBackup, savePersistedState, STORAGE_KEYS
} from "../src/persistence.js";
import { createSessionPersistence } from "../src/session-persistence.js";
import { reconnectLocalFile, releaseQueueUrls } from "../src/local-library.js";

const source = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));

class MemoryStorage {
  constructor(initial) { this.values = new Map(initial ? Object.entries(initial) : []); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

function profile(filters = [], overrides = {}) {
  return {
    schemaVersion: 1, id: "integration-profile", name: "Integration profile",
    filters,
    dsp: {
      enabled: true, preampDb: 0, headroomMode: "auto", manualHeadroomDb: 4,
      safetyMarginDb: 0.3, clippingPolicy: "auto", limiterEnabled: false,
      ...overrides.dsp
    },
    target: overrides.target ?? null,
    deviceBinding: overrides.deviceBinding ?? null,
    metadata: {
      createdAtUtc: "2026-11-05T00:00:00.000Z",
      modifiedAtUtc: "2026-11-05T00:00:00.000Z",
      source: "integration-test"
    },
    ...Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== "dsp"))
  };
}

function filter(id, kind = "peak", gainDb = 0) {
  return { id, kind, gainDb, frequencyHz: 1000, q: 1, channel: "stereo", enabled: true };
}

/**
 * Executes the production IIFE with the real profile adapter, engine and
 * persistence modules. Only DOM painting, audio output/device I/O and notices
 * are replaced. Control handlers, profile import/hydration, native profile
 * preparation and save/load logic remain the production functions.
 */
function appHarness(storage = new MemoryStorage()) {
  const elements = new Map();
  const audioUpdates = [];
  const notices = [];
  function element(selector) {
    if (elements.has(selector)) return elements.get(selector);
    const listeners = new Map();
    const attributes = new Map();
    const value = {
      value: "", currentTime: 0, paused: true, style: { setProperty() {} }, dataset: {},
      classList: { toggle() {}, add() {}, remove() {} },
      setAttribute(name, content) { attributes.set(name, content); },
      getAttribute(name) { return attributes.get(name) ?? null; },
      removeAttribute(name) { attributes.delete(name); },
      addEventListener(name, listener) {
        const current = listeners.get(name) || [];
        current.push(listener); listeners.set(name, current);
      },
      dispatch(name, event = {}) { for (const callback of listeners.get(name) || []) callback.call(value, event); },
      querySelector: (child) => element(selector + " " + child),
      querySelectorAll: () => [],
      appendChild() {}, close() { this.open = false; }, showModal() { this.open = true; },
      focus() {}, click() { value.dispatch("click"); }, pause() { this.paused = true; },
      load() {}
    };
    elements.set(selector, value);
    return value;
  }
  const document = {
    querySelector: element, querySelectorAll: () => [], addEventListener() {},
    body: { dataset: {} }, baseURI: "http://localhost/"
  };
  const context = {
    migrateCurrentV2State, BrowserUzjamEngineClient, effectiveFilterFrequencyHz,
    parseUzjamPresetFile, serializeUzjamPresetFile, uzjamPresetFilename, validateAndCloneProfile,
    APP_STATE_SCHEMA_VERSION, clearPersistedState, createSettingsBackup, loadPersistedState,
    readSettingsBackup, savePersistedState, createSessionPersistence,
    reconnectLocalFile, releaseQueueUrls,
    parseBlob: async () => ({ common: {}, format: {} }),
    document, localStorage: storage, sessionStorage: new MemoryStorage(),
    window: { addEventListener() {}, location: { reload() {} } },
    navigator: {}, URL, Blob, console, setTimeout, clearTimeout, setInterval, clearInterval,
    testEffects: { audioUpdates, notices }
  };
  const start = source.indexOf("(function () {");
  const end = source.lastIndexOf("  initialize();");
  if (start < 0 || end <= start) throw new Error("Production app bootstrap boundary changed; update the integration harness.");
  const injection = `
  renderGraph = function () {};
  renderSafety = function () {};
  renderToneZoneRail = function () {};
  updateFaderValues = function () {};
  renderBandStrip = function () {};
  renderInspector = function () {};
  renderLinearEq = function () {};
  renderEditorChrome = function () {};
  renderProfiles = function () {};
  updateHistoryButtons = function () {};
  rebuildAudioGraph = function () {};
  updateAudioParameters = function () {
    testEffects.audioUpdates.push({ profile: engineClient.getProfileSync(), analysis: engineAnalysis });
  };
  showToast = function (title, message) { testEffects.notices.push({ title: title, message: message }); };
  globalThis.testApi = {
    state: state, syncEngineAnalysis: syncEngineAnalysis, setFaderValue: setFaderValue,
    persistedState: persistedState, validatePreset: validatePreset,
    hydrateEditorFromProfile: hydrateEditorFromProfile, canonicalProfileFromEditor: canonicalProfileFromEditor,
    profileForNative: profileForNative, applyUnsafeChoice: applyUnsafeChoice,
    bindEvents: bindEvents, applyProfile: applyProfile,
    getProfile: function () { return engineClient.getProfileSync(); },
    getAnalysis: function () { return engineAnalysis; },
    setSolo: function (id) { soloBandId = id; }
  };
})();
`;
  vm.runInNewContext(source.slice(start, end) + injection, context, { filename: "uzjam-app-integration.js" });
  return { api: context.testApi, storage, element, audioUpdates, notices };
}

function loadCanonical(harness, input, layout) {
  const accepted = harness.api.validatePreset(input);
  harness.api.state.uzjamProfile = accepted.uzjamProfile;
  harness.api.hydrateEditorFromProfile(accepted.uzjamProfile, layout);
  harness.api.syncEngineAnalysis();
  return accepted;
}

test("traditional band fader updates engine analysis and audio parameters immediately", () => {
  const harness = appHarness();
  loadCanonical(harness, profile([filter("voice")]));
  const before = plain(harness.api.getAnalysis());
  const band = harness.api.state.bands[0];
  harness.api.setFaderValue({ band }, 6, true);

  assert.equal(harness.api.getProfile().filters.find((item) => item.id === "voice").gainDb, 6);
  assert.notDeepEqual(plain(harness.api.getAnalysis().requestedResponse), before.requestedResponse);
  assert.notDeepEqual(plain(harness.api.getAnalysis().effectiveResponse), before.effectiveResponse);
  assert.ok(harness.api.getAnalysis().headroom.appliedHeadroomDb > before.headroom.appliedHeadroomDb);
  assert.equal(harness.audioUpdates.at(-1).profile.filters.find((item) => item.id === "voice").gainDb, 6);
  assert.equal(harness.audioUpdates.at(-1).analysis, harness.api.getAnalysis());
});

test("preamp fader changes effective gain and survives a saved-state reload", () => {
  const harness = appHarness();
  loadCanonical(harness, profile([filter("voice", "peak", -2)], {
    dsp: { headroomMode: "off", clippingPolicy: "allowClipping" }
  }));
  const before = harness.api.getAnalysis().headroom.effectivePreampLinear;
  harness.api.setFaderValue({ preamp: true }, -7.5, false);

  assert.equal(harness.api.getProfile().dsp.preampDb, -7.5);
  assert.ok(harness.api.getAnalysis().headroom.effectivePreampLinear < before);
  const saved = JSON.parse(harness.storage.getItem(STORAGE_KEYS.primary));
  assert.equal(saved.uzjamProfile.dsp.preampDb, -7.5);
  const reloaded = appHarness(harness.storage);
  assert.equal(reloaded.api.state.preampDb, -7.5);
  assert.equal(reloaded.api.getProfile().dsp.preampDb, -7.5);
});

test("Basic musical faders update the same canonical engine as Advanced bands", () => {
  const harness = appHarness();
  harness.api.state.mode = "basic";
  harness.api.syncEngineAnalysis();
  const band = harness.api.state.toneBands.find((item) => item.id === "tone-punch");
  harness.api.setFaderValue({ band }, -3.5, true);
  assert.equal(harness.api.getProfile().filters.find((item) => item.id === "tone-punch").gainDb, -3.5);
  assert.equal(harness.api.persistedState().uzjamProfile.filters.find((item) => item.id === "tone-punch").gainDb, -3.5);
});

test("Advanced exact fader values are preserved beyond the convenient slider span", () => {
  const harness = appHarness();
  loadCanonical(harness, profile([filter("precision")]));
  harness.api.state.mode = "advanced";
  harness.api.setFaderValue({ band: harness.api.state.bands[0] }, 24, true, true);
  harness.api.setFaderValue({ preamp: true }, 15, true, true);
  const snapshot = harness.api.persistedState();
  assert.equal(snapshot.uzjamProfile.filters.find((item) => item.id === "precision").gainDb, 24);
  assert.equal(snapshot.uzjamProfile.dsp.preampDb, 15);
});

test("canonical import retains every supported filter kind, bypass, exact values and metadata", () => {
  const kinds = ["peak", "lowShelf", "highShelf", "lowPass", "highPass", "notch", "bandPass", "allPass"];
  const input = profile(kinds.map((kind, index) => ({
    ...filter("import-" + index, kind, 24), frequencyHz: 1000 + index * 100, q: 0.8 + index / 10,
    channel: index % 3 === 0 ? "left" : index % 3 === 1 ? "right" : "stereo"
  })), {
    dsp: { enabled: false, preampDb: 15, manualHeadroomDb: 27, safetyMarginDb: 1.7, limiterEnabled: true },
    target: { id: "target", name: "Custom target", correctionStrength: 0.75 },
    deviceBinding: { headphoneId: "headphone", outputDeviceId: "dac" }
  });
  const harness = appHarness();
  const accepted = loadCanonical(harness, input);
  assert.deepEqual(plain(accepted.uzjamProfile), input);
  const snapshot = harness.api.persistedState().uzjamProfile;
  for (const original of input.filters) {
    assert.deepEqual(plain(snapshot.filters.find((item) => item.id === original.id)), original);
  }
  assert.equal(snapshot.dsp.enabled, false);
  assert.equal(snapshot.dsp.preampDb, 15);
  assert.equal(snapshot.dsp.manualHeadroomDb, 27);
  assert.equal(snapshot.dsp.safetyMarginDb, 1.7);
  assert.equal(snapshot.dsp.limiterEnabled, true);
  assert.deepEqual(plain(snapshot.target), input.target);
  assert.deepEqual(plain(snapshot.deviceBinding), input.deviceBinding);
  assert.equal(snapshot.metadata.createdAtUtc, input.metadata.createdAtUtc);
  assert.equal(snapshot.metadata.source, input.metadata.source);
});

test("invalid canonical data is rejected before mutating the current tuning", () => {
  const harness = appHarness();
  const before = plain(harness.api.getProfile());
  assert.throws(() => harness.api.validatePreset({ ...profile(), schemaVersion: 999 }), /schemaVersion/);
  assert.throws(() => harness.api.validatePreset(profile([{ ...filter("bad"), frequencyHz: -1 }])), /frequencyHz/);
  assert.deepEqual(plain(harness.api.getProfile()), before);
});

test("saving and applying a 30-band profile restores its selected bank and other banks", () => {
  const harness = appHarness();
  const filters = Array.from({ length: 30 }, (_, index) => ({
    ...filter("band-" + index), frequencyHz: 25 * Math.pow(800, index / 29)
  }));
  loadCanonical(harness, profile(filters));
  harness.api.state.mode = "advanced";
  harness.api.state.bandBanks["15"][0].gain = -4;
  harness.api.bindEvents();
  harness.element("#newProfileName").value = "Thirty-band detail";
  harness.element("#newProfileDevice").value = "Test DAC";
  harness.element("#newProfileForm").dispatch("submit", { submitter: { value: "default" }, preventDefault() {} });
  const saved = harness.api.state.profiles[0];
  assert.equal(saved.advancedBandCount, 30);
  assert.equal(saved.uzjamProfile.filters.filter((item) => item.id.startsWith("band-")).length, 30);

  harness.api.state.advancedBandCount = 10;
  harness.api.state.bands = [];
  harness.api.applyProfile(saved, false);
  assert.equal(harness.api.state.advancedBandCount, 30);
  assert.equal(harness.api.state.bands.length, 30);
  assert.equal(harness.api.state.bandBanks["15"][0].gain, -4);
});

test("Save-profile Cancel and Close submission do not create or activate a profile", () => {
  const harness = appHarness();
  harness.api.bindEvents();
  harness.element("#newProfileName").value = "Should not be saved";
  const count = harness.api.state.profiles.length;
  const active = harness.api.state.activeProfileId;
  harness.element("#newProfileForm").dispatch("submit", {
    submitter: { value: "cancel" },
    preventDefault() { throw new Error("Cancel should keep native dialog behavior."); }
  });
  assert.equal(harness.api.state.profiles.length, count);
  assert.equal(harness.api.state.activeProfileId, active);
});

test("native Solo selects the same filter while preserving the stored profile", () => {
  const harness = appHarness();
  loadCanonical(harness, profile([filter("one", "peak", 3), filter("two", "lowShelf", 2)]));
  const original = harness.api.getProfile();
  harness.api.setSolo("two");
  const native = harness.api.profileForNative(original);
  assert.deepEqual(Array.from(native.filters.filter((item) => item.enabled), (item) => item.id), ["two"]);
  assert.equal(original.filters.filter((item) => item.enabled).length, original.filters.length);
  harness.api.state.compareBypass = true;
  assert.equal(harness.api.profileForNative(original).dsp.enabled, false);
});

test("Allow clipping disables both headroom and the native/browser limiter intent", () => {
  const harness = appHarness();
  loadCanonical(harness, profile([filter("boost", "peak", 6)], { dsp: { limiterEnabled: true } }));
  harness.api.applyUnsafeChoice();
  const current = harness.api.getProfile();
  assert.equal(harness.api.state.truePeakGuard, false);
  assert.equal(current.dsp.headroomMode, "off");
  assert.equal(current.dsp.clippingPolicy, "allowClipping");
  assert.equal(current.dsp.limiterEnabled, false);
  assert.equal(harness.api.getAnalysis().headroom.appliedHeadroomDb, 0);
  assert.equal(harness.api.persistedState().uzjamProfile.dsp.limiterEnabled, false);
});

test("Default editor and Resume playback preferences govern startup and saved position", () => {
  const harness = appHarness();
  harness.api.state.settings.defaultMode = "advanced";
  harness.api.state.settings.resumePlayback = true;
  harness.api.state.queue = [{ id: "queue-track", libraryId: "local-track", title: "Music", url: "blob:old", playable: true }];
  harness.api.state.currentQueueIndex = 0;
  harness.element("#audioElement").currentTime = 47.5;
  savePersistedState(harness.storage, harness.api.persistedState());
  const reloaded = appHarness(harness.storage);
  assert.equal(reloaded.api.state.mode, "advanced");
  assert.equal(reloaded.api.state.playbackPosition, 47.5);
  assert.equal(reloaded.api.state.queue[0].playable, false);
  assert.equal(reloaded.api.state.queue[0].url, undefined);

  reloaded.api.state.settings.resumePlayback = false;
  const disabled = reloaded.api.persistedState();
  assert.equal(disabled.playbackPosition, 0);
  assert.equal(disabled.queue.length, 0);
  assert.equal(disabled.currentQueueIndex, -1);
});
