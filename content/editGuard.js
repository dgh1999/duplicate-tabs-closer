"use strict";

// Tells Duplicate Tabs Closer that the user typed into this page, so the tab is not closed
// as a duplicate (closing a tab from an extension skips the page's "unsaved changes" prompt).
// Only a flag is sent: never the text, the field or the page URL.
(() => {
    if (globalThis.__dtcEditGuardLoaded) return;
    globalThis.__dtcEditGuardLoaded = true;

    const NON_TEXT_INPUT_TYPES = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "search", "submit"]);

    const isTextEntry = (element) => {
        if (!element) return false;
        if (element.isContentEditable) return true;
        if (element instanceof HTMLTextAreaElement) return true;
        return element instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(element.type);
    };

    const onInput = (event) => {
        if (!event.isTrusted) return;
        const target = event.composedPath()[0];
        if (!isTextEntry(target)) return;
        document.removeEventListener("input", onInput, true);
        chrome.runtime.sendMessage({ action: "tabEdited" }).catch(() => {
            // The extension was reloaded or the worker is restarting: listen again.
            document.addEventListener("input", onInput, true);
        });
    };

    document.addEventListener("input", onInput, true);
})();