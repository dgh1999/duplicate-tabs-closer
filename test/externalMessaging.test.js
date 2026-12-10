"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadBackground } = require("./fakeBrowser");

const flush = async () => {
    for (let i = 0; i < 10; i += 1) await new Promise(resolve => setImmediate(resolve));
};

// Delivers a message to the first registered listener and reports what happened.
const deliver = async (listeners, message, sender) => {
    const responses = [];
    const keepOpen = listeners[0](message, sender, r => responses.push(r));
    await flush();
    return { keepOpen, responses };
};

const PAUSE = { action: "toggleMonitorPause" };
const SET_OPTION = { action: "setStoredOption", data: { name: "onDuplicateTabDetected", value: "A", refresh: false } };

test("published manifests do not open messaging to every extension", () => {
    for (const file of ["manifest-c.json", "manifest-f.json"]) {
        const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", file), "utf8"));
        const ids = manifest.externally_connectable ? manifest.externally_connectable.ids || [] : [];
        assert.ok(!ids.includes("*"), `${file} allows every extension through externally_connectable`);
    }
});

test("no extension is trusted by default", () => {
    const { api } = loadBackground();
    assert.equal(api.TRUSTED_EXTERNAL_SENDER_IDS.length, 0);
});

test("an unknown extension cannot change settings", async () => {
    const { state } = loadBackground();
    const { keepOpen, responses } = await deliver(state.listeners.onMessageExternal, SET_OPTION, { id: "some-other-extension" });
    assert.equal(keepOpen, false);
    assert.deepEqual(responses, []);
    assert.equal(state.localWrites, 0);
});

test("an unknown extension cannot read settings or pause monitoring", async () => {
    const { state } = loadBackground();
    state.localStorage.whiteList = { value: "https://private.example.com/*" };
    for (const message of [{ action: "getStoredOptions" }, PAUSE, { action: "getMonitorPauseState" }]) {
        const { keepOpen, responses } = await deliver(state.listeners.onMessageExternal, message, { id: "some-other-extension" });
        assert.equal(keepOpen, false, message.action);
        assert.deepEqual(responses, [], message.action);
    }
});

test("a sender without an extension id is ignored", async () => {
    const { state } = loadBackground();
    for (const sender of [null, {}, { url: "https://example.com/" }]) {
        const { responses } = await deliver(state.listeners.onMessageExternal, SET_OPTION, sender);
        assert.deepEqual(responses, []);
    }
    assert.equal(state.localWrites, 0);
});

test("a listed test extension can still drive the extension", async () => {
    const { api, state } = loadBackground();
    api.TRUSTED_EXTERNAL_SENDER_IDS.push("dtc-test-id");
    const { responses } = await deliver(state.listeners.onMessageExternal, SET_OPTION, { id: "dtc-test-id" });
    assert.equal(responses.length, 1);
    assert.equal(state.localStorage.onDuplicateTabDetected.value, "A");
});

test("the extension's own popup and options page are unaffected", async () => {
    const { state } = loadBackground();
    const { responses } = await deliver(state.listeners.onMessage, SET_OPTION, { id: "this-extension" });
    assert.equal(responses.length, 1);
    assert.equal(state.localStorage.onDuplicateTabDetected.value, "A");
});