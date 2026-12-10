"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBackground } = require("./fakeBrowser");

const MINUTE = 60000;
const TABS = [{ id: 1, url: "https://example.com/a" }, { id: 2, url: "https://example.com/a" }];

const flush = async () => {
    for (let i = 0; i < 10; i += 1) await new Promise(resolve => setImmediate(resolve));
};

const assertAround = (actual, expected, message) => {
    assert.ok(Math.abs(actual - expected) < 2000, `${message}: expected about ${expected}, got ${actual}`);
};

for (const minutes of [15, 60]) {
    test(`pause for ${minutes} minutes stores the end time and schedules a resume alarm`, async () => {
        const { api, state } = loadBackground(TABS);
        const expectedEnd = Date.now() + (minutes * MINUTE);
        await api.pauseMonitoring(minutes);
        const pauseState = api.getMonitorPauseState();
        assert.equal(pauseState.paused, true);
        assertAround(pauseState.pausedUntil, expectedEnd, "pausedUntil");
        assert.equal(state.session.monitoringPaused, true);
        assert.equal(state.session.monitoringPausedUntil, pauseState.pausedUntil);
        const alarm = state.alarms.get(api.RESUME_MONITORING_ALARM);
        assert.ok(alarm, "resume alarm is scheduled");
        assert.equal(alarm.scheduledTime, pauseState.pausedUntil);
    });
}

test("pause until restart has no end time and no alarm", async () => {
    const { api, state } = loadBackground(TABS);
    await api.pauseMonitoring(15);
    await api.pauseMonitoring(null);
    assert.deepEqual({ ...api.getMonitorPauseState() }, { paused: true, pausedUntil: null });
    assert.equal(state.session.monitoringPaused, true);
    assert.equal(state.session.monitoringPausedUntil, null);
    assert.equal(state.alarms.size, 0, "switching to an open-ended pause clears the timed alarm");
});

test("the resume alarm ends a timed pause", async ({ mock }) => {
    mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { api, state } = loadBackground(TABS);
    await api.pauseMonitoring(60);
    const alarm = state.alarms.get(api.RESUME_MONITORING_ALARM);
    mock.timers.setTime(alarm.scheduledTime + MINUTE);
    await api.onResumeMonitoringAlarm(alarm);
    await flush();
    assert.deepEqual({ ...api.getMonitorPauseState() }, { paused: false, pausedUntil: null });
    assert.equal(state.session.monitoringPaused, false);
    assert.equal(state.session.monitoringPausedUntil, null);
    assert.equal(state.alarms.size, 0);
    assert.ok(state.messages.some(m => m.action === "setStoredOption" && m.data.name === "onDuplicateTabDetected"), "panel dropdown is restored");
});

test("an unrelated alarm does not resume monitoring", async () => {
    const { api } = loadBackground(TABS);
    await api.pauseMonitoring(15);
    await api.onResumeMonitoringAlarm({ name: "something-else" });
    assert.equal(api.getMonitorPauseState().paused, true);
});

test("a stale resume alarm does not end a pause until restart", async () => {
    const { api } = loadBackground(TABS);
    await api.pauseMonitoring(null);
    await api.onResumeMonitoringAlarm({ name: api.RESUME_MONITORING_ALARM });
    assert.equal(api.getMonitorPauseState().paused, true);
});

test("an alarm from a previous pause leaves a newer timed pause active", async ({ mock }) => {
    mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { api, state } = loadBackground(TABS);
    await api.pauseMonitoring(15);
    const previousAlarm = state.alarms.get(api.RESUME_MONITORING_ALARM);
    await api.resumeMonitoring();
    await api.pauseMonitoring(60);
    const nextAlarm = state.alarms.get(api.RESUME_MONITORING_ALARM);

    mock.timers.setTime(previousAlarm.scheduledTime);
    await api.onResumeMonitoringAlarm(previousAlarm);
    assert.deepEqual({ ...api.getMonitorPauseState() }, { paused: true, pausedUntil: nextAlarm.scheduledTime });
    assert.equal(state.alarms.get(api.RESUME_MONITORING_ALARM), nextAlarm);
});

test("resuming by hand during a timed pause clears the alarm", async () => {
    const { api, state } = loadBackground(TABS);
    await api.pauseMonitoring(15);
    await api.toggleMonitorPause();
    await flush();
    assert.deepEqual({ ...api.getMonitorPauseState() }, { paused: false, pausedUntil: null });
    assert.equal(state.alarms.size, 0);
});

test("the keyboard shortcut toggle pauses until restart", async () => {
    const { api, state } = loadBackground(TABS);
    await api.toggleMonitorPause();
    assert.deepEqual({ ...api.getMonitorPauseState() }, { paused: true, pausedUntil: null });
    assert.equal(state.alarms.size, 0);
});

test("invalid durations are rejected and leave monitoring running", async () => {
    const { api, state } = loadBackground(TABS);
    for (const minutes of [0, -15, 5, 1e9, Number.NaN, "15"]) {
        await assert.rejects(api.pauseMonitoring(minutes), /Invalid pause duration/);
    }
    assert.equal(api.getMonitorPauseState().paused, false);
    assert.equal(state.alarms.size, 0);
});

test("startup clears a timed pause that ended while the worker was asleep", async () => {
    const { api, state } = loadBackground(TABS, {}, { monitoringPaused: true, monitoringPausedUntil: Date.now() - 1000 });
    const paused = await api.restoreMonitorPauseState();
    assert.equal(paused, false);
    assert.deepEqual({ ...api.getMonitorPauseState() }, { paused: false, pausedUntil: null });
    assert.equal(state.session.monitoringPaused, false);
    assert.equal(state.session.monitoringPausedUntil, null);
});

test("startup keeps a timed pause that has not ended and re-arms its alarm", async () => {
    const until = Date.now() + (10 * MINUTE);
    const { api, state } = loadBackground(TABS, {}, { monitoringPaused: true, monitoringPausedUntil: until });
    const paused = await api.restoreMonitorPauseState();
    assert.equal(paused, true);
    assert.deepEqual({ ...api.getMonitorPauseState() }, { paused: true, pausedUntil: until });
    assert.equal(state.alarms.get(api.RESUME_MONITORING_ALARM).scheduledTime, until);
});

test("startup keeps a pause until restart from before this change", async () => {
    const { api, state } = loadBackground(TABS, {}, { monitoringPaused: true });
    assert.equal(await api.restoreMonitorPauseState(), true);
    assert.deepEqual({ ...api.getMonitorPauseState() }, { paused: true, pausedUntil: null });
    assert.equal(state.alarms.size, 0);
});

test("auto-close works again once a timed pause ends", async ({ mock }) => {
    mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { api, state } = loadBackground(TABS, { onDuplicateTabDetected: "A" });
    await api.pauseMonitoring(15);
    const alarm = state.alarms.get(api.RESUME_MONITORING_ALARM);
    mock.timers.setTime(alarm.scheduledTime);
    await api.onResumeMonitoringAlarm(alarm);
    await flush();
    await api.searchForDuplicateTabsToClose({ ...state.tabs.at(-1) });
    await flush();
    assert.deepEqual(state.removed, [2]);
});