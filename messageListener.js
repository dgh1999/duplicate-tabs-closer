"use strict";

// Content scripts run inside web pages, so a compromised page process could forge their
// messages. They may only report typed input; every other action needs an extension page.
const isFromWebPage = (sender) => Boolean(sender && sender.tab) &&
    !(sender.url || "").startsWith(chrome.runtime.getURL(""));

const handleMessage = (message, sender, response) => {
    if (!message || !message.action) return;
    if (message.action === "tabEdited") {
        if (sender && sender.tab && sender.id === chrome.runtime.id) markTabEdited(sender.tab.id);
        return;
    }
    if (isFromWebPage(sender)) return;
    switch (message.action) {
        case "setStoredOption": {
            if (!message.data || !(message.data.name in defaultOptions)) return response({});
            setStoredOption(message.data.name, message.data.value, message.data.refresh).
                then(() => response({})).catch(() => response({}));
            return true;
        }
        case "setStoredOptions": {
            if (!message.data || typeof message.data.options !== "object") return response({});
            const opts = Object.entries(message.data.options).filter(([name]) => name in defaultOptions);
            if (!opts.length) return response({});
            Promise.all(opts.map(([name, value]) => setStoredOption(name, value, false))).
                then(() => refreshGlobalDuplicateTabsInfo()).
                then(() => response({})).
                catch(() => response({}));
            return true;
        }
        case "getStoredOptions": {
            getStoredOptions().then(storedOptions => response({ data: storedOptions })).catch(() => response({}));
            return true;
        }
        case "getDuplicateTabs": {
            if (!message.data) return response({});
            if (monitoringPaused) {
                chrome.runtime.sendMessage({ action: "updateDuplicateTabsTable", data: { duplicateTabs: null } }).catch(() => {
                // ignore: panel may not be open
            });
            } else {
                requestDuplicateTabsFromPanel(message.data.windowId);
            }
            response({});
            break;
        }
        case "closeDuplicateTabs": {
            if (!message.data) return response({});
            closeDuplicateTabs(message.data.windowId, message.data.skipWhitelisted);
            response({});
            break;
        }
        case "toggleMonitorPause": {
            toggleMonitorPause().then(() => response(getMonitorPauseState())).catch(() => response({}));
            return true;
        }
        case "pauseMonitoring": {
            // data.minutes: 15 or 60 for a timed pause, null to pause until the browser restarts.
            const minutes = message.data && typeof message.data.minutes === "number" ? message.data.minutes : null;
            pauseMonitoring(minutes).then(() => response(getMonitorPauseState())).catch(() => response({}));
            return true;
        }
        case "resumeMonitoring": {
            resumeMonitoring().then(() => response(getMonitorPauseState())).catch(() => response({}));
            return true;
        }
        case "getMonitorPauseState": {
            response(getMonitorPauseState());
            break;
        }
    }
};

// Extension IDs allowed to control this extension through runtime.sendMessage.
// When the manifest has no externally_connectable key, Chrome and Firefox let EVERY
// installed extension message this one, so this list is the only gate. Keep it empty
// in published builds; to run the dtc-test companion, add its ID here locally.
const TRUSTED_EXTERNAL_SENDER_IDS = [];

const isTrustedExternalSender = (sender) => Boolean(sender && sender.id) && TRUSTED_EXTERNAL_SENDER_IDS.includes(sender.id);

const handleExternalMessage = (message, sender, response) => {
    if (!isTrustedExternalSender(sender)) return false;
    return handleMessage(message, sender, response);
};

chrome.runtime.onMessage.addListener(handleMessage);
if (chrome.runtime.onMessageExternal) {
    chrome.runtime.onMessageExternal.addListener(handleExternalMessage);
}