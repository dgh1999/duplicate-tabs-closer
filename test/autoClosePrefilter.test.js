"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBackground, matchesPattern } = require("./fakeBrowser");

const flush = async () => {
    for (let i = 0; i < 10; i += 1) await new Promise(resolve => setImmediate(resolve));
};

// Runs auto-close for the newest tab and returns the ids that were closed.
const runAutoClose = async (urlsOrTabs, optionOverrides = {}) => {
    const tabs = urlsOrTabs.map((t, i) => (typeof t === "string" ? { id: i + 1, url: t } : { id: i + 1, ...t }));
    const { api, state } = loadBackground(tabs, { onDuplicateTabDetected: "A", ...optionOverrides });
    const observed = state.tabs.at(-1);
    await api.searchForDuplicateTabsToClose({ ...observed });
    await flush();
    return state.removed;
};

const BOOLEAN_MATCHING_OPTIONS = ["ignore3w", "caseInsensitive", "ignoreSearchPart", "ignoreHashPart", "ignorePathPart", "keepTabWithHttps"];

const URLS = [
    "https://example.com/a",
    "https://example.com/a/",
    "https://www.example.com/a",
    "http://example.com/a",
    "https://example.com/A",
    "https://Example.com/a",
    "https://example.com/a?x=1",
    "https://example.com/a?x=2#s",
    "https://example.com/a#section",
    "https://example.com/b",
    "https://sub.example.com/a",
    "https://www.sub.example.com/a",
    "https://example.com:8080/a",
    "https://other.com/a",
    "http://localhost:3000/a",
    "http://localhost:3000/a/",
    "http://192.168.1.10/a",
    "http://192.168.1.10/a?q=1"
];

test("pre-filter pattern is never narrower than getMatchingURL, for every option combination", () => {
    const combinations = BOOLEAN_MATCHING_OPTIONS.reduce(
        (combos, name) => combos.flatMap(c => [{ ...c, [name]: false }, { ...c, [name]: true }]),
        [{}]
    );
    for (const overrides of combinations) {
        const { api } = loadBackground([], overrides);
        for (const observed of URLS) {
            const pattern = api.getMatchPatternURL(observed);
            if (pattern === null) continue;
            for (const other of URLS) {
                if (api.getMatchingURL(observed) !== api.getMatchingURL(other)) continue;
                const message = `options ${JSON.stringify(overrides)}: pattern ${pattern} for ${observed} excludes duplicate ${other}`;
                assert.ok(matchesPattern(pattern, other), message);
            }
        }
    }
});

test("pre-filter still narrows the query to the observed host", () => {
    const { api } = loadBackground([], {});
    assert.equal(api.getMatchPatternURL("https://example.com/a?b=1#c"), "*://example.com/*");
    assert.equal(api.getMatchPatternURL("file:///home/me/a.html"), null);
    assert.equal(api.getMatchPatternURL("about:newtab"), "about:newtab*");
});

test("pre-filter covers www and bare domain when 'Ignore www' is on", () => {
    const { api } = loadBackground([], { ignore3w: true });
    assert.equal(api.getMatchPatternURL("https://www.example.com/a"), "*://*.example.com/*");
    assert.equal(api.getMatchPatternURL("http://localhost:3000/a"), "*://localhost/*");
    assert.equal(api.getMatchPatternURL("http://192.168.1.10/a"), "*://192.168.1.10/*");
});

const REGRESSIONS = [
    ["Ignore www", { ignore3w: true }, ["https://example.com/a", "https://www.example.com/a"]],
    ["Ignore case", { caseInsensitive: true }, ["https://example.com/foo", "https://example.com/Foo"]],
    ["Ignore query (newer tab has no query)", { ignoreSearchPart: true }, ["https://example.com/a?x=1", "https://example.com/a"]],
    ["Ignore hash", { ignoreHashPart: true }, ["https://example.com/a#s", "https://example.com/a"]],
    ["trailing slash (default options)", {}, ["https://example.com/a/", "https://example.com/a"]]
];

for (const [name, overrides, urls] of REGRESSIONS) {
    test(`auto-close closes the newer duplicate: ${name}`, async () => {
        assert.deepEqual(await runAutoClose(urls, overrides), [2]);
    });
}

test("auto-close closes a same-title tab on a different site in 'URL match or title match' mode", async () => {
    const closed = await runAutoClose([
        { url: "https://example.com/a", title: "Release notes" },
        { url: "https://mirror.example.org/b", title: "Release notes" }
    ], { titleMatchMode: "T" });
    assert.deepEqual(closed, [2]);
});

test("auto-close leaves unrelated tabs alone", async () => {
    assert.deepEqual(await runAutoClose(["https://example.com/a", "https://example.com/b"]), []);
    assert.deepEqual(await runAutoClose(["https://example.com/a", "https://other.com/a"], { ignorePathPart: true }), []);
    assert.deepEqual(await runAutoClose([
        { url: "https://example.com/a", title: "One" },
        { url: "https://other.com/b", title: "Two" }
    ], { titleMatchMode: "T" }), []);
});