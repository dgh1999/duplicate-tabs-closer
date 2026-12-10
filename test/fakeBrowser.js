"use strict";

// Loads the extension's background scripts into an isolated context with a minimal fake
// chrome.* API, so the matching and auto-close logic can be tested in Node.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const BACKGROUND_SCRIPTS = ["helper.js", "tabsInfo.js", "options.js", "urlUtils.js", "badge.js", "tst.js", "worker.js", "pause.js", "messageListener.js"];
const EXPORTS = [
    "options", "defaultOptions", "setOptions", "tabsInfo", "environment", "getMatchingURL", "getMatchPatternURL", "searchForDuplicateTabsToClose",
    "pauseMonitoring", "resumeMonitoring", "toggleMonitorPause", "getMonitorPauseState", "restoreMonitorPauseState",
    "onResumeMonitoringAlarm", "RESUME_MONITORING_ALARM"
];
const OPTIONAL_EXPORTS = ["TRUSTED_EXTERNAL_SENDER_IDS"];

// Chrome/Firefox match pattern semantics for "<scheme>://<host>/<path>" patterns:
// scheme "*" matches http and https, host "*.example.com" matches example.com and its
// subdomains, and the path glob is matched against path + query (never the fragment).
const matchesPattern = (pattern, url) => {
    const browserPattern = !pattern.includes("://") || (/^(about|chrome|edge|opera|vivaldi|brave):/).test(pattern);
    if (browserPattern) return url.startsWith(pattern.replace(/\*$/, ""));
    const m = pattern.match(/^(\*|https?):\/\/([^/]+)(\/.*)$/);
    if (!m) throw new Error(`Invalid match pattern: ${pattern}`);
    const [, scheme, host, pathGlob] = m;
    if (!URL.canParse(url)) return false;
    const uri = new URL(url);
    const protocol = uri.protocol.slice(0, -1);
    if (scheme === "*" ? !["http", "https"].includes(protocol) : protocol !== scheme) return false;
    const hostOk = host.startsWith("*.")
        ? uri.hostname === host.slice(2) || uri.hostname.endsWith(`.${host.slice(2)}`)
        : uri.hostname === host;
    if (!hostOk) return false;
    const pathRe = new RegExp(`^${pathGlob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
    return pathRe.test(uri.pathname + uri.search);
};

const createBrowser = (tabs = [], session = {}) => {
    const state = {
        localStorage: {},
        localWrites: 0,
        listeners: { onMessage: [], onMessageExternal: [] },
        tabs: tabs.map(t => ({ status: "complete", active: false, pinned: false, windowId: 1, index: 0, title: "", ...t })),
        removed: [],
        queries: [],
        session: { ...session },
        alarms: new Map(),
        messages: []
    };
    const lastError = { value: null };
    const withCallback = (cb, fn) => {
        try {
            const result = fn();
            lastError.value = null;
            if (cb) cb(result);
        } catch (err) {
            lastError.value = { message: err.message };
            if (cb) cb();
            lastError.value = null;
        }
    };
    const findTab = id => {
        const tab = state.tabs.find(t => t.id === id);
        if (!tab) throw new Error(`No tab with id: ${id}.`);
        return tab;
    };
    const chrome = {
        runtime: {
            get lastError() {
                return lastError.value;
            },
            sendMessage: (message) => {
                state.messages.push(message);
                return Promise.resolve();
            },
            onMessage: { addListener: fn => state.listeners.onMessage.push(fn) },
            onMessageExternal: { addListener: fn => state.listeners.onMessageExternal.push(fn) },
            getContexts: () => Promise.resolve([]),
            getURL: p => `chrome-extension://test/${p}`
        },
        storage: {
            session: {
                get: (keys) => {
                    const names = typeof keys === "string" ? [keys] : keys;
                    const result = {};
                    for (const key of names || Object.keys(state.session)) if (key in state.session) result[key] = state.session[key];
                    return Promise.resolve(result);
                },
                set: (items) => {
                    Object.assign(state.session, items);
                    return Promise.resolve();
                },
                remove: (keys) => {
                    for (const key of [].concat(keys)) delete state.session[key];
                    return Promise.resolve();
                }
            },
            local: {
                get: (k, cb) => cb(JSON.parse(JSON.stringify(state.localStorage))),
                set: (o, cb) => {
                    state.localWrites += 1;
                    Object.assign(state.localStorage, JSON.parse(JSON.stringify(o)));
                    if (cb) cb();
                },
                remove: (k, cb) => cb && cb()
            }
        },
        alarms: {
            create: (name, info) => {
                state.alarms.set(name, { name, scheduledTime: info.when });
                return Promise.resolve();
            },
            clear: (name) => Promise.resolve(state.alarms.delete(name)),
            get: (name) => Promise.resolve(state.alarms.get(name))
        },
        action: { setBadgeText: (o, cb) => cb && cb(), setBadgeBackgroundColor: (o, cb) => cb && cb(), setIcon: () => null },
        windows: {
            getAll: (o, cb) => withCallback(cb, () => [...new Set(state.tabs.map(t => t.windowId))].map(id => ({ id }))),
            getLastFocused: (o, cb) => withCallback(cb, () => ({ id: 1 })),
            update: (id, props, cb) => withCallback(cb, () => null)
        },
        tabs: {
            get: (id, cb) => withCallback(cb, () => ({ ...findTab(id) })),
            query: (info, cb) => withCallback(cb, () => {
                state.queries.push({ ...info });
                const inWindow = t => info.windowId === null || typeof info.windowId === "undefined" || t.windowId === info.windowId;
                const matchesUrl = t => !info.url || matchesPattern(info.url, t.url);
                return state.tabs.filter(t => inWindow(t) && matchesUrl(t)).map(t => ({ ...t }));
            }),
            remove: (ids, cb) => withCallback(cb, () => {
                for (const id of [].concat(ids)) {
                    findTab(id);
                    state.removed.push(id);
                    state.tabs = state.tabs.filter(t => t.id !== id);
                }
            }),
            update: (id, props, cb) => withCallback(cb, () => Object.assign(findTab(id), props)),
            move: (id, props, cb) => withCallback(cb, () => Object.assign(findTab(id), props)),
            reload: (id, cb) => withCallback(cb, () => null)
        }
    };
    return { chrome, state };
};

const loadBackground = (tabs = [], storedOptionOverrides = {}, session = {}) => {
    const { chrome, state } = createBrowser(tabs, session);
    const context = vm.createContext({
        console, Date, URL, setTimeout, clearTimeout,
        navigator: { userAgent: "Chrome" },
        chrome
    });
    const source = BACKGROUND_SCRIPTS.map(f => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n;\n");
    const optionalExports = OPTIONAL_EXPORTS.map(name => `${name}: typeof ${name} === "undefined" ? null : ${name}`);
    vm.runInContext(`${source}\n;globalThis.__api = { ${[...EXPORTS, ...optionalExports].join(", ")} };`, context);
    const api = context.__api;
    const storedOptions = {};
    for (const [key, { value }] of Object.entries(api.defaultOptions)) storedOptions[key] = { value };
    storedOptions.environment.value = "chrome";
    for (const [key, value] of Object.entries(storedOptionOverrides)) storedOptions[key] = { value };
    api.setOptions(storedOptions);
    api.environment.isChrome = true;
    api.environment.isFirefox = false;
    for (const tab of state.tabs) api.tabsInfo.setTab(tab.id, { url: tab.url, complete: true, lastComplete: tab.id });
    return { api, state };
};

module.exports = { loadBackground, matchesPattern };