"use strict";

// "Keep tab with typed input": a content script (content/editGuard.js) reports the first time
// the user types into a form field, and the close logic then keeps that tab. The script needs
// host access, which is an optional permission requested only when the user turns the option on.
const EDIT_GUARD_SCRIPT_ID = "dtc-edit-guard";
const EDIT_GUARD_SCRIPT_FILE = "content/editGuard.js";
const EDIT_GUARD_ORIGINS = ["http://*/*", "https://*/*"];

const hasEditGuardPermission = async () => {
    try {
        return await chrome.permissions.contains({ origins: EDIT_GUARD_ORIGINS });
    } catch {
        return false;
    }
};

// Pages that were already open when the option was turned on never got the registered script.
const injectEditGuardIntoOpenTabs = async () => {
    const tabs = await getTabs({ url: EDIT_GUARD_ORIGINS });
    if (!tabs) return;
    await Promise.all(tabs.filter(tab => !tab.discarded).map(tab => chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: [EDIT_GUARD_SCRIPT_FILE]
    }).catch(() => {
        // ignore: restricted page (web store, reader view) or tab closed meanwhile
    })));
};

const _syncEditGuard = async (injectOpenTabs) => {
    if (!chrome.scripting || !chrome.scripting.registerContentScripts) return;
    const wanted = Boolean(options.keepEditedTab) && await hasEditGuardPermission();
    const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [EDIT_GUARD_SCRIPT_ID] });
    if (wanted && registered.length === 0) {
        const script = {
            id: EDIT_GUARD_SCRIPT_ID,
            js: [EDIT_GUARD_SCRIPT_FILE],
            matches: EDIT_GUARD_ORIGINS,
            allFrames: true,
            runAt: "document_idle"
        };
        await chrome.scripting.registerContentScripts([script]);
        if (injectOpenTabs) await injectEditGuardIntoOpenTabs();
    } else if (!wanted && registered.length > 0) {
        await chrome.scripting.unregisterContentScripts({ ids: [EDIT_GUARD_SCRIPT_ID] });
    }
};

// Calls are chained so two quick toggles cannot both try to register the same script id.
let _editGuardSyncChain = Promise.resolve();

const syncEditGuard = (injectOpenTabs = false) => {
    const run = () => _syncEditGuard(injectOpenTabs).catch(() => {
        // ignore: the next option change or startup will retry
    });
    _editGuardSyncChain = _editGuardSyncChain.then(run, run);
    return _editGuardSyncChain;
};

const onEditGuardPermissionsAdded = (permissions) => {
    if (permissions && permissions.origins && permissions.origins.length) syncEditGuard(true);
};

const onEditGuardPermissionsRemoved = async (permissions) => {
    if (!permissions || !permissions.origins || !permissions.origins.length) return;
    await ensureInitialized();
    // The user revoked site access in the browser's settings: turn the option off so the
    // settings page does not claim a protection that can no longer work.
    if (options.keepEditedTab && !await hasEditGuardPermission()) setStoredOption("keepEditedTab", false, true);
    else syncEditGuard();
};

// A new document in the top frame starts with no typed input.
const onEditGuardCommitted = async (details) => {
    if (details.frameId !== 0 || details.tabId < 0) return;
    await ensureInitialized();
    tabsInfo.clearEditedTab(details.tabId);
};

const markTabEdited = (tabId) => {
    if (typeof tabId !== "number" || tabId < 0) return;
    tabsInfo.setEditedTab(tabId);
};