"use strict";

// Monitoring pause state. The pause lives in chrome.storage.session, so it survives a Chrome
// service worker restart but is cleared when the browser restarts ("until restart").
// A timed pause also stores the time it ends and schedules an alarm that resumes monitoring.

let monitoringPaused = false;
let monitoringPausedUntil = null;

const RESUME_MONITORING_ALARM = "dtc-resume-monitoring";
const PAUSE_DURATIONS_MINUTES = [15, 60];

const isValidPauseDuration = (minutes) => minutes === null || PAUSE_DURATIONS_MINUTES.includes(minutes);

const clearResumeAlarm = async () => {
	if (!chrome.alarms) return;
	try {
		await chrome.alarms.clear(RESUME_MONITORING_ALARM);
	} catch {
		// ignore: alarm may not exist
	}
};

const scheduleResumeAlarm = async (when) => {
	if (!chrome.alarms) return;
	await chrome.alarms.create(RESUME_MONITORING_ALARM, { when });
};

const getMonitorPauseState = () => ({ paused: monitoringPaused, pausedUntil: monitoringPausedUntil });

// Reads the pause state from session storage at startup. Returns true when monitoring stays paused.
// A timed pause that ended while the worker was asleep is cleared here.
const restoreMonitorPauseState = async () => {
	const sessionData = await chrome.storage.session.get(["monitoringPaused", "monitoringPausedUntil"]);
	monitoringPaused = sessionData.monitoringPaused || false;
	monitoringPausedUntil = (monitoringPaused && typeof sessionData.monitoringPausedUntil === "number") ? sessionData.monitoringPausedUntil : null;
	if (monitoringPaused && monitoringPausedUntil !== null) {
		if (monitoringPausedUntil <= Date.now()) {
			monitoringPaused = false;
			monitoringPausedUntil = null;
			await chrome.storage.session.set({ monitoringPaused: false, monitoringPausedUntil: null });
			await clearResumeAlarm();
		} else {
			await scheduleResumeAlarm(monitoringPausedUntil);
		}
	}
	return monitoringPaused;
};

// minutes: one of PAUSE_DURATIONS_MINUTES, or null to pause until the browser restarts.
const pauseMonitoring = async (minutes) => {
	if (!isValidPauseDuration(minutes)) throw new Error(`Invalid pause duration: ${minutes}`);
	const wasPaused = monitoringPaused;
	monitoringPaused = true;
	monitoringPausedUntil = minutes === null ? null : Date.now() + (minutes * 60000);
	await chrome.storage.session.set({ monitoringPaused, monitoringPausedUntil });
	if (monitoringPausedUntil === null) await clearResumeAlarm();
	else await scheduleResumeAlarm(monitoringPausedUntil);
	if (wasPaused) return;
	chrome.runtime.sendMessage({ action: "setStoredOption", data: { name: "onDuplicateTabDetected", value: "N" } }).catch(() => {
		// ignore: panel may not be open
	});
	setPausedBadge();
	chrome.runtime.sendMessage({ action: "updateDuplicateTabsTable", data: { duplicateTabs: null } }).catch(() => {
		// ignore: panel may not be open
	});
};

const resumeMonitoring = async () => {
	const wasPaused = monitoringPaused;
	monitoringPaused = false;
	monitoringPausedUntil = null;
	await chrome.storage.session.set({ monitoringPaused, monitoringPausedUntil });
	await clearResumeAlarm();
	if (!wasPaused) return;
	await tabsInfo.initialize();
	setBadgeIcon();
	updateBadgeStyle();
	refreshGlobalDuplicateTabsInfo();
	// Restore the panel dropdown to the actual stored mode (was visually overridden to "N" on pause).
	chrome.runtime.sendMessage({ action: "setStoredOption", data: { name: "onDuplicateTabDetected", value: options.autoCloseTab ? "A" : "N" } }).catch(() => {
		// ignore: panel may not be open
	});
};

// Keyboard shortcut and legacy callers: pause until restart, or resume.
const toggleMonitorPause = () => (monitoringPaused ? resumeMonitoring() : pauseMonitoring(null));

const onResumeMonitoringAlarm = async (alarm) => {
	if (!alarm || alarm.name !== RESUME_MONITORING_ALARM) return;
	if (!monitoringPaused || monitoringPausedUntil === null) return;
	// A queued alarm from an earlier pause uses the same name. Wait for the current deadline.
	if (Date.now() < monitoringPausedUntil) return;
	await resumeMonitoring();
};