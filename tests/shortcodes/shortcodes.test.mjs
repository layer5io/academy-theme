// Builds one page per parameter value with this theme and checks that "false" turns a shortcode option off.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("../..", import.meta.url));

// The parameters as they are written in the shortcode call, and the options that should be on.
const options = ["muted", "autoplay", "loop"];
const video = {
  "video-none": ["", []],
  "video-true": ['muted="true" autoplay="true" loop="true"', options],
  "video-false": ['muted="false" autoplay="false" loop="false"', []],
  "video-capitalised-false": ['muted="False" autoplay="FALSE" loop="False"', []],
  "video-unquoted-true": ["muted=true autoplay=true loop=true", options],
  "video-unquoted-false": ["muted=false autoplay=false loop=false", []],
  "video-only-muted": ['muted="true" autoplay="false" loop="false"', ["muted"]],
  "video-only-autoplay": ['muted="false" autoplay="true" loop="false"', ["autoplay"]],
  "video-only-loop": ['muted="false" autoplay="false" loop="true"', ["loop"]],
};
// The parameter, and whether the link should be shown.
const embed = {
  "embed-none": ["", true],
  "embed-true": ['showOpenLink="true"', true],
  "embed-false": ['showOpenLink="false"', false],
  "embed-capitalised-false": ['showOpenLink="False"', false],
  "embed-unquoted-false": ["showOpenLink=false", false],
};

let tmp;

const writePage = (slug, shortcode, extraFrontMatter = "") => {
  const dir = join(tmp, "content/learning-paths/org/path", slug);
  mkdirSync(dir, { recursive: true });
  const fm = extraFrontMatter ? `title: ${slug}\n${extraFrontMatter}` : `title: ${slug}`;
  writeFileSync(join(dir, "_index.md"), `---\n${fm}\n---\n\n${shortcode}\n`);
};
const readPage = (slug) => readFileSync(join(tmp, "public/learning-paths/org/path", slug, "index.html"), "utf8");

const decodeHtmlAttr = (value) =>
  value.replace(/&#34;|&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const extractTabSyncScripts = (html) =>
  [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1])
    .filter((code) => code.includes("data-hextra-tab-group"));

const extractTabGroups = (html) => {
  const groups = [];
  const navRe = /<ul[^>]*\sid="(hextra-tabs-\d+)"[^>]*\sdata-hextra-tab-group="([^"]*)"[^>]*>([\s\S]*?)<\/ul>/g;
  for (const match of html.matchAll(navRe)) {
    const buttons = [...match[3].matchAll(/<button[^>]*\sid="([^"]+)"[^>]*data-bs-toggle="tab"[^>]*>/g)].map((b) => ({
      id: b[1],
      listeners: {},
      addEventListener(type, fn) {
        (this.listeners[type] ||= []).push(fn);
      },
      dispatch(type) {
        for (const fn of this.listeners[type] || []) fn();
      },
      closest(sel) {
        return sel === "[data-hextra-tab-group]" ? nav : null;
      },
    }));
    const nav = {
      id: match[1],
      dataset: { hextraTabGroup: decodeHtmlAttr(match[2]) },
      buttons,
      querySelectorAll(sel) {
        return sel === '[data-bs-toggle="tab"]' ? buttons : [];
      },
    };
    groups.push(nav);
  }
  return groups;
};

const runTabSyncLifecycle = (html, { initialStorage = {}, provideBootstrap = true, localStorage } = {}) => {
  const scripts = extractTabSyncScripts(html);
  assert.equal(scripts.length, 1, "expected exactly one tab-sync script per page");
  const groups = extractTabGroups(html);
  assert.ok(groups.length >= 2, "expected at least two synced tab groups");

  const storage = new Map(Object.entries(initialStorage));
  const shown = [];
  const docListeners = {};
  let parsedGroups = groups.slice(0, 1);

  const document = {
    readyState: "loading",
    addEventListener(type, fn) {
      (docListeners[type] ||= []).push(fn);
    },
    querySelectorAll(sel) {
      if (sel === "[data-hextra-tab-group]") return parsedGroups;
      if (sel === '[data-hextra-tab-group] [data-bs-toggle="tab"]') return parsedGroups.flatMap((g) => g.buttons);
      const attrMatch = sel.match(/^\[data-hextra-tab-group="([^"]*)"\]$/);
      if (attrMatch) return parsedGroups.filter((g) => g.dataset.hextraTabGroup === attrMatch[1]);
      throw new SyntaxError(`'${sel}' is not a valid selector.`);
    },
  };

  const sandbox = {
    document,
    localStorage: localStorage ?? {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    encodeURIComponent,
    Array,
  };
  sandbox.window = sandbox;

  // Phase 1: inline script executes right after the first tab group, before later groups and before main.js loads bootstrap.
  vm.runInNewContext(scripts[0], sandbox);

  // Phase 2: remaining DOM finishes parsing, main.js defines bootstrap, then DOMContentLoaded fires.
  parsedGroups = groups;
  if (provideBootstrap) {
    sandbox.bootstrap = {
      Tab: class Tab {
        constructor(el) {
          this.el = el;
        }
        show() {
          shown.push(this.el.id);
        }
      },
    };
  }
  document.readyState = "interactive";
  for (const fn of docListeners.DOMContentLoaded || []) fn();

  return { groups, storage, shown };
};

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "shortcodes-"));
  for (const [slug, [params]] of Object.entries(video)) {
    writePage(slug, `{{< local-video src="/demo.mp4" ${params} >}}`);
  }
  for (const [slug, [params]] of Object.entries(embed)) {
    writePage(slug, `{{< meshery-design-embed id="embedded-design-1" src="embed.js" ${params} >}}`);
  }
  const syncedTabsBody = [
    '{{< hextra/tabs >}}',
    '  {{< hextra/tab name="Alpha" >}}First A{{< /hextra/tab >}}',
    '  {{< hextra/tab name=`Beta "2"` >}}First B{{< /hextra/tab >}}',
    '{{< /hextra/tabs >}}',
    '',
    '{{< hextra/tabs >}}',
    '  {{< hextra/tab name="Alpha" >}}Second A{{< /hextra/tab >}}',
    '  {{< hextra/tab name=`Beta "2"` >}}Second B{{< /hextra/tab >}}',
    '{{< /hextra/tabs >}}',
  ].join("\n");
  writePage("tabs-sync-on", syncedTabsBody, "tabs:\n  sync: true");
  writePage("tabs-sync-default", syncedTabsBody);
  execFileSync("hugo", ["-e", "dev", "--logLevel", "error", "--contentDir", join(tmp, "content"), "--destination", join(tmp, "public")], {
    cwd: root,
    stdio: "inherit",
  });
});

after(() => rmSync(tmp, { recursive: true, force: true }));

for (const [slug, [params, on]] of Object.entries(video)) {
  test(`local-video ${params || "without options"}`, () => {
    const [tag] = readPage(slug).match(/<video[^>]*>/);
    assert.deepEqual(options.filter((option) => new RegExp(`\\s${option}[\\s>]`).test(tag)), on, tag);
  });
}

for (const [slug, [params, on]] of Object.entries(embed)) {
  test(`meshery-design-embed ${params || "without options"}`, () => {
    const page = readPage(slug);
    assert.ok(page.includes('id="embedded-design-1"'), "the design is embedded");
    assert.ok(page.includes('class="meshery-embed-wrapper"'), "the embed wrapper class is present");
    assert.ok(
      !/<style[^>]*>[\s\S]*?\.meshery-embed-container\b[\s\S]*?<\/style>/i.test(page),
      "inline embed style block is not emitted",
    );
    assert.equal(page.includes("/catalog/content/design/1"), on, "Open Design link");
    assert.equal(page.includes('class="meshery-embed-open-link"'), on, "Open Design button class");
  });
}

test("hextra/tabs omits sync script and group attribute by default", () => {
  const page = readPage("tabs-sync-default");
  assert.equal(extractTabSyncScripts(page).length, 0, "no sync script when tabs.sync is not enabled");
  assert.ok(!page.includes("data-hextra-tab-group"), "no group attribute when sync is off");
});

test("hextra/tabs restores saved tab across all groups after DOMContentLoaded and Bootstrap load", () => {
  const page = readPage("tabs-sync-on");
  const key = `hextra-tab-${encodeURIComponent('Alpha,Beta "2"')}`;
  const { groups, shown } = runTabSyncLifecycle(page, { initialStorage: { [key]: "1" } });
  assert.deepEqual(shown, [groups[0].buttons[1].id, groups[1].buttons[1].id]);
});

test("hextra/tabs syncs clicks from later tab groups and handles quotes in tab names", () => {
  const page = readPage("tabs-sync-on");
  const key = `hextra-tab-${encodeURIComponent('Alpha,Beta "2"')}`;
  const { groups, storage, shown } = runTabSyncLifecycle(page);
  groups[1].buttons[1].dispatch("shown.bs.tab");
  assert.equal(storage.get(key), "1");
  assert.deepEqual(shown, [groups[0].buttons[1].id]);

  groups[0].buttons[0].dispatch("shown.bs.tab");
  assert.equal(storage.get(key), "0");
  assert.deepEqual(shown, [groups[0].buttons[1].id, groups[1].buttons[0].id]);
});

test("hextra/tabs does not throw when bootstrap.Tab is unavailable", () => {
  const page = readPage("tabs-sync-on");
  const key = `hextra-tab-${encodeURIComponent('Alpha,Beta "2"')}`;
  const { groups, shown } = runTabSyncLifecycle(page, {
    initialStorage: { [key]: "1" },
    provideBootstrap: false,
  });
  groups[0].buttons[1].dispatch("shown.bs.tab");
  assert.deepEqual(shown, []);
});

test("hextra/tabs still syncs groups when localStorage throws", () => {
  const page = readPage("tabs-sync-on");
  const { groups, shown } = runTabSyncLifecycle(page, {
    localStorage: {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
    },
  });
  groups[0].buttons[1].dispatch("shown.bs.tab");
  assert.deepEqual(shown, [groups[1].buttons[1].id]);
  groups[1].buttons[0].dispatch("shown.bs.tab");
  assert.deepEqual(shown, [groups[1].buttons[1].id, groups[0].buttons[0].id]);
});
