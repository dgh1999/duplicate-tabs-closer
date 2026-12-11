"use strict";

const getElement = (sel, ctx = document) => ctx.querySelector(sel);
const getElements = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

const areSameArrays = (array1, array2) => {
    if (!array1 && !array2) return true;
    if (!array1 || !array2 || array1.length !== array2.length) return false;
    return array1.every((t, i) => t.id === array2[i].id &&
        t.isRetained === array2[i].isRetained &&
        t.whitelisted === array2[i].whitelisted);
};

const buildTabRow = (duplicateTab, activeWindowId) => {
    const tr = document.createElement("tr");
    tr.setAttribute("tabId", parseInt(duplicateTab.id, 10));
    tr.setAttribute("windowId", parseInt(duplicateTab.windowId, 10));
    if (!duplicateTab.isRetained) tr.classList.add("tab-row-duplicate");
    if (duplicateTab.whitelisted) tr.setAttribute("data-whitelisted", "true");

    const tdIcon = document.createElement("td");
    tdIcon.className = "td-tab-icon";
    const img = document.createElement("img");
    img.src = duplicateTab.icon || "../images/default-favicon.png";
    img.alt = "";
    tdIcon.appendChild(img);

    const tdTitle = document.createElement("td");
    tdTitle.className = "td-tab-title";
    tdTitle.title = duplicateTab.url;
    if (duplicateTab.containerColor) {
        tdTitle.style.textDecorationColor = duplicateTab.containerColor;
    }
    if (duplicateTab.whitelisted) {
        const badge = document.createElement("span");
        badge.className = "whitelist-row-badge fa-solid fa-shield-halved";
        badge.title = chrome.i18n.getMessage("whitelistedTab");
        tdTitle.appendChild(badge);
        tdTitle.appendChild(document.createTextNode(" "));
    }
    if (duplicateTab.windowId === activeWindowId) {
        tdTitle.appendChild(document.createTextNode(duplicateTab.title));
    } else {
        const em = document.createElement("em");
        em.textContent = duplicateTab.title;
        tdTitle.appendChild(em);
    }

    const tdClose = document.createElement("td");
    tdClose.className = "td-close-button";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-tab-close";
    btn.setAttribute("aria-label", chrome.i18n.getMessage("closeTabButton"));
    btn.textContent = "×";
    tdClose.appendChild(btn);

    tr.appendChild(tdIcon);
    tr.appendChild(tdTitle);
    tr.appendChild(tdClose);
    return tr;
};

const buildDuplicateTabRows = (duplicateTabs, activeWindowId) => duplicateTabs.map(tab => buildTabRow(tab, activeWindowId));

const buildGroupedDuplicateTabRows = (duplicateTabs, activeWindowId) => {
    const rows = [];
    const groups = new Map();
    duplicateTabs.forEach(tab => {
        if (!groups.has(tab.groupIndex)) groups.set(tab.groupIndex, []);
        groups.get(tab.groupIndex).push(tab);
    });
    groups.forEach((tabs) => {
        const headerTr = document.createElement("tr");
        headerTr.className = "tr-group-header collapsed";
        headerTr.dataset.groupTabIds = tabs.filter(t => !t.isRetained).map(t => t.id).join(",");
        if (tabs.every(tab => tab.whitelisted)) headerTr.setAttribute("data-whitelisted", "true");

        const tdHeader = document.createElement("td");
        tdHeader.className = "td-group-header-cell";
        tdHeader.colSpan = 2;

        const chevron = document.createElement("span");
        chevron.className = "fa-solid fa-chevron-right fa-xs";
        chevron.setAttribute("aria-hidden", "true");

        const img = document.createElement("img");
        img.src = tabs[0].icon || "../images/default-favicon.png";
        img.alt = "";
        img.className = "group-favicon";

        const titleSpan = document.createElement("span");
        titleSpan.className = "group-header-title";
        titleSpan.title = tabs[0].url;
        titleSpan.textContent = tabs[0].title;

        const badge = document.createElement("span");
        badge.className = "group-count-badge";
        badge.textContent = chrome.i18n.getMessage("tabsCount", [String(tabs.length)]);

        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "btn-tab-close btn-group-close";
        closeBtn.setAttribute("aria-label", chrome.i18n.getMessage("closeGroup"));
        closeBtn.textContent = "×";

        const innerDiv = document.createElement("div");
        innerDiv.className = "group-header-inner";
        innerDiv.append(chevron, img, titleSpan, badge);
        tdHeader.appendChild(innerDiv);

        const tdClose = document.createElement("td");
        tdClose.className = "td-close-button";
        tdClose.appendChild(closeBtn);

        headerTr.append(tdHeader, tdClose);
        rows.push(headerTr);

        tabs.forEach(tab => {
            const row = buildTabRow(tab, activeWindowId);
            row.classList.add("group-row", "group-collapsed");
            rows.push(row);
        });
    });
    return rows;
};

// "system" follows the OS / browser light-dark setting: Sky when light, Charcoal when dark.
const SYSTEM_DARK_THEME = "charcoal";
const SYSTEM_LIGHT_THEME = "light";
const systemDarkQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
let selectedTheme = "light";

const resolveTheme = (value) => {
    if (value !== "system") return value;
    return systemDarkQuery && systemDarkQuery.matches ? SYSTEM_DARK_THEME : SYSTEM_LIGHT_THEME;
};

const THEME_CACHE_KEY = "dtcTheme";

const applyTheme = (value) => {
    selectedTheme = value;
    try {
        localStorage.setItem(THEME_CACHE_KEY, value);
    } catch {
        // localStorage unavailable: the theme is still applied once options load.
    }
    const theme = resolveTheme(value);
    const darkThemes = ["ocean", "charcoal", "purple", "teal", "oled"];
    const lightThemes = ["sage", "rose", "amber", "slate", "violet"];
    const isDark = darkThemes.includes(theme);
    document.documentElement.setAttribute("data-bs-theme", isDark ? "dark" : "light");
    document.documentElement.classList.remove(...[...darkThemes, ...lightThemes].map(t => `theme-${t}`));
    if (theme !== "light") document.documentElement.classList.add(`theme-${theme}`);
};

// Apply the last used theme right away so the page does not flash light before options load.
(() => {
    let cached = null;
    try {
        cached = localStorage.getItem(THEME_CACHE_KEY);
    } catch {
        // ignore
    }
    applyTheme(cached || "system");
})();

if (systemDarkQuery) {
    systemDarkQuery.addEventListener("change", () => {
        if (selectedTheme === "system") applyTheme("system");
    });
}

const updateIgnorePathPartDependents = (checked) => {
    document.getElementById("ignoreSearchPart").disabled = checked;
    document.getElementById("ignoreHashPart").disabled = checked;
};

const updatePrioritizeActiveWindowState = (scopeValue) => {
    const el = document.getElementById("prioritizeActiveWindow");
    if (el) el.disabled = scopeValue !== "A" && scopeValue !== "CA";
};

const updateGroupButton = (grouped) => {
    const btn = document.getElementById("groupDuplicateTabsBtn");
    if (!btn) return;
    btn.classList.toggle("active", grouped);
    btn.setAttribute("aria-pressed", String(grouped));
};

const updateHideWhitelistedButton = (hidden) => {
    const btn = document.getElementById("hideWhitelistedTabsBtn");
    if (!btn) return;
    btn.classList.toggle("active", hidden);
    btn.setAttribute("aria-pressed", String(hidden));
    document.getElementById("duplicateTabsTable")?.classList.toggle("hide-whitelisted", hidden);
};

let highlightBottomScrollShadowTimer = null;
const highlightBottomScrollShadow = () => {
    clearTimeout(highlightBottomScrollShadowTimer);
    const container = document.getElementById("duplicateTabsTableContainer");
    if (!container.classList.contains("table-scrollable-overflow")) return;
    container.classList.toggle("highlight-scroll-bottom", true);
    highlightBottomScrollShadowTimer = setTimeout(() => container.classList.toggle("highlight-scroll-bottom", false), 400);
};

const getHighlightBounds = (textarea) => {
    const cs = window.getComputedStyle(textarea);
    const pt = parseFloat(cs.paddingTop);
    const text = textarea.value;
    const pos = textarea.selectionStart;
    const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
    const lineEndRaw = text.indexOf("\n", pos);
    const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;
    let m = textarea._mirror;
    if (!m) {
        m = document.createElement("div");
        m.setAttribute("aria-hidden", "true");
        m.style.cssText = "position:fixed;top:-9999px;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;padding:0;margin:0;border:0;box-sizing:content-box;";
        document.body.appendChild(m);
        textarea._mirror = m;
    }
    m.style.width = `${textarea.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)}px`;
    m.style.font = cs.font;
    m.style.lineHeight = cs.lineHeight;
    let topOffset = 0;
    if (lineStart > 0) {
        m.textContent = text.substring(0, lineStart);
        topOffset = m.scrollHeight;
    }
    m.textContent = text.substring(lineStart, lineEnd) || " ";
    return { top: pt + topOffset, bottom: pt + topOffset + m.scrollHeight };
};

const requestCloseDuplicateTabs = (skipWhitelisted) => sendMessage("closeDuplicateTabs", { "windowId": activeWindowId, skipWhitelisted });

const saveOption = (name, value, refresh) => sendMessage("setStoredOption", { name, value, refresh });

const EDIT_GUARD_HOST_ORIGINS = ["http://*/*", "https://*/*"];

// "Keep tab with typed input" needs site access for its content script. The permission request
// must start inside the click handler (a user gesture), before any await. The option is saved
// before the answer arrives because Firefox can close a popup while its prompt is showing; the
// background turns the script on only once the permission is actually granted.
const saveKeepEditedTabOption = async (checkbox) => {
    if (!checkbox.checked) {
        await saveOption("keepEditedTab", false, true);
        chrome.permissions.remove({ origins: EDIT_GUARD_HOST_ORIGINS }).catch(() => {
            // ignore: nothing to remove
        });
        return;
    }
    const request = chrome.permissions.request({ origins: EDIT_GUARD_HOST_ORIGINS });
    await saveOption("keepEditedTab", true, true);
    const granted = await request.catch(() => false);
    if (granted) return;
    checkbox.checked = false;
    await saveOption("keepEditedTab", false, true);
};

const requestGetDuplicateTabs = () => sendMessage("getDuplicateTabs", { "windowId": activeWindowId });

const changeAutoCloseOptionState = (state, resize) => {
    const el = document.getElementById("onRemainingTabGroup");
    if (el) el.classList.toggle("hidden", state !== "A");
    if (resize) resizeDuplicateTabsPanel();
};

const setDuplicateTableButtonsEnabled = (closeBtn, groupBtn, hideBtn, enabled) => {
    [closeBtn, groupBtn, hideBtn].forEach(btn => {
        btn.classList.toggle("disabled", !enabled);
        btn.setAttribute("aria-disabled", String(!enabled));
        if (enabled) btn.removeAttribute("disabled");
        else btn.setAttribute("disabled", "");
    });
};

const formatPauseEndTime = (pausedUntil) => new Date(pausedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

// Text shown in the duplicate tabs list while monitoring is paused.
const getPausedMessage = (pausedUntil) => (typeof pausedUntil === "number"
    ? chrome.i18n.getMessage("monitoringPausedUntil", formatPauseEndTime(pausedUntil))
    : chrome.i18n.getMessage("monitoringPaused"));

const updatePauseButton = (paused, pausedUntil = null) => {
    const btn = document.getElementById("pauseMonitorBtn");
    if (!btn) return;
    const icon = btn.querySelector("span");
    btn.classList.toggle("paused", paused);
    btn.setAttribute("aria-pressed", paused ? "true" : "false");
    if (paused) {
        if (icon) icon.className = "fa-solid fa-play fa-lg";
        const label = typeof pausedUntil === "number"
            ? chrome.i18n.getMessage("resumeMonitoringPausedUntil", formatPauseEndTime(pausedUntil))
            : chrome.i18n.getMessage("resumeMonitoring");
        btn.setAttribute("aria-label", label);
        btn.setAttribute("title", label);
        btn.removeAttribute("aria-haspopup");
    } else {
        if (icon) icon.className = "fa-solid fa-pause fa-lg";
        btn.setAttribute("aria-label", chrome.i18n.getMessage("pauseMonitoring"));
        btn.setAttribute("title", chrome.i18n.getMessage("pauseMonitoring"));
        btn.setAttribute("aria-haspopup", "menu");
    }
};

const applyLineHighlight = (textarea) => {
    const { top, bottom } = getHighlightBounds(textarea);
    const s = textarea.scrollTop;
    textarea.style.backgroundImage = `linear-gradient(transparent ${top - s}px, rgba(0, 0, 0, 0.075) ${top - s}px, rgba(0, 0, 0, 0.075) ${bottom - s}px, transparent ${bottom - s}px)`;
};

const applyPausedStateUI = (paused, pausedUntil = null) => {
    const sel = document.getElementById("onDuplicateTabDetected");
    if (sel) sel.disabled = paused;
    updatePauseButton(paused, pausedUntil);
};

// Reads { paused, pausedUntil } from session storage. pausedUntil is null for "until restart".
const getPauseState = async () => {
    const data = await chrome.storage.session.get(["monitoringPaused", "monitoringPausedUntil"]);
    const paused = data.monitoringPaused || false;
    return { paused, pausedUntil: paused && typeof data.monitoringPausedUntil === "number" ? data.monitoringPausedUntil : null };
};

const registerPauseListener = (fn) => {
    chrome.storage.session.onChanged.addListener((changes) => {
        if (!("monitoringPaused" in changes) && !("monitoringPausedUntil" in changes)) return;
        getPauseState().then(state => fn(state.paused, state.pausedUntil));
    });
};

// Pause button: when monitoring runs, opens a menu to pause for 15 minutes, 1 hour or until the
// browser restarts; when paused, resumes. applyFn(paused, pausedUntil) updates the page.
const PAUSE_MENU_ITEMS = [
    { minutes: 15, label: "pauseFor15Minutes" },
    { minutes: 60, label: "pauseFor1Hour" },
    { minutes: null, label: "pauseUntilRestart" }
];

const registerPauseButton = (btn, applyFn) => {
    if (!btn) return;
    const menu = document.createElement("div");
    menu.id = "pauseMonitorMenu";
    menu.className = "pause-menu hidden";
    menu.setAttribute("role", "menu");
    const closeMenu = (refocus) => {
        if (menu.classList.contains("hidden")) return;
        menu.classList.add("hidden");
        document.body.style.minHeight = "";
        btn.setAttribute("aria-expanded", "false");
        if (refocus) btn.focus();
    };
    const onResponse = (resp) => {
        if (resp && typeof resp.paused === "boolean") applyFn(resp.paused, resp.pausedUntil ?? null);
    };
    for (const item of PAUSE_MENU_ITEMS) {
        const entry = document.createElement("button");
        entry.type = "button";
        entry.className = "pause-menu-item";
        entry.setAttribute("role", "menuitem");
        entry.textContent = chrome.i18n.getMessage(item.label);
        entry.addEventListener("click", (event) => {
            event.stopPropagation();
            closeMenu(true);
            sendMessage("pauseMonitoring", { minutes: item.minutes }).then(onResponse);
        });
        menu.appendChild(entry);
    }
    document.body.appendChild(menu);
    const openMenu = () => {
        const rect = btn.getBoundingClientRect();
        menu.classList.remove("hidden");
        const left = Math.min(rect.left, document.documentElement.clientWidth - menu.offsetWidth - 4);
        menu.style.left = `${Math.max(4, left)}px`;
        menu.style.top = `${rect.bottom + 4}px`;
        // The browser popup sizes itself to the page: make room so the menu is not clipped.
        document.body.style.minHeight = `${rect.bottom + menu.offsetHeight + 12}px`;
        btn.setAttribute("aria-expanded", "true");
        menu.querySelector(".pause-menu-item").focus();
    };
    btn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (btn.classList.contains("paused")) {
            sendMessage("resumeMonitoring").then(onResponse);
        } else if (menu.classList.contains("hidden")) {
            openMenu();
        } else {
            closeMenu(false);
        }
    });
    menu.addEventListener("keydown", (event) => {
        const items = [...menu.querySelectorAll(".pause-menu-item")];
        const index = items.indexOf(document.activeElement);
        if (event.key === "Escape") {
            event.preventDefault();
            closeMenu(true);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            items[(index + step + items.length) % items.length].focus();
        }
    });
    document.addEventListener("click", (event) => {
        if (!menu.contains(event.target)) closeMenu(false);
    });
    window.addEventListener("blur", () => closeMenu(false));
};

const registerDuplicateTableClickHandler = (table, resizeFn) => {
    table.addEventListener("click", (e) => {
        const groupCloseBtn = e.target.closest(".btn-group-close");
        if (groupCloseBtn) {
            e.stopPropagation();
            const headerRow = groupCloseBtn.closest(".tr-group-header");
            if (!headerRow) return;
            headerRow.dataset.groupTabIds.split(",").filter(Boolean).map(Number).forEach(id => removeTab(id));
            return;
        }
        const headerRow = e.target.closest(".tr-group-header");
        if (headerRow) {
            const isCollapsed = headerRow.classList.toggle("collapsed");
            let row = headerRow.nextElementSibling;
            while (row && row.classList.contains("group-row")) {
                row.classList.toggle("group-collapsed", isCollapsed);
                row = row.nextElementSibling;
            }
            resizeFn(false);
            return;
        }
        const titleCell = e.target.closest(".td-tab-title");
        if (titleCell) {
            const row = titleCell.parentElement;
            const tabId = parseInt(row.getAttribute("tabId"), 10);
            const windowId = parseInt(row.getAttribute("windowId"), 10);
            focusTab(tabId, windowId).catch(err => console.error("DTC: focusTab failed:", err));
        }
        const closeCell = e.target.closest(".td-close-button");
        if (closeCell) {
            const row = closeCell.parentElement;
            const tabId = parseInt(row.getAttribute("tabId"), 10);
            removeTab(tabId);
        }
    });
};

const localizePopup = (node = document.documentElement) => {
    node.querySelectorAll("[i18n-content]").forEach(el => {
        el.textContent = chrome.i18n.getMessage(el.getAttribute("i18n-content"));
    });
    node.querySelectorAll("[i18n-aria-label]").forEach(el => {
        el.setAttribute("aria-label", chrome.i18n.getMessage(el.getAttribute("i18n-aria-label")));
    });
    node.querySelectorAll("[i18n-title]").forEach(el => {
        el.setAttribute("title", chrome.i18n.getMessage(el.getAttribute("i18n-title")));
    });
};