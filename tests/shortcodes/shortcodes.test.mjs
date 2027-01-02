// Builds one page per parameter value with this theme and checks that "false" turns a shortcode option off.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("../..", import.meta.url));
const base = "http://localhost/academy/";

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
const jupyterAllowUnsafe = {
  "jupyter-allow-omitted": ["", false],
  "jupyter-allow-empty": ['allowUnsafeHTML=""', false],
  "jupyter-allow-quoted-false": ['allowUnsafeHTML="false"', false],
  "jupyter-allow-unquoted-false": ["allowUnsafeHTML=false", false],
  "jupyter-allow-quoted-true": ['allowUnsafeHTML="true"', true],
  "jupyter-allow-capitalised-true": ['allowUnsafeHTML="True"', true],
  "jupyter-allow-uppercase-true": ['allowUnsafeHTML="TRUE"', true],
  "jupyter-allow-unquoted-true": ["allowUnsafeHTML=true", true],
};

const sampleNotebook = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { language_info: { name: "python" } },
  cells: [
    {
      cell_type: "markdown",
      metadata: {},
      source: ["### Notebook Demo\n", "\n", "Notebook intro text."],
    },
    {
      cell_type: "code",
      metadata: {},
      execution_count: 1,
      source: ["print('hello')\n", "1 + 1"],
      outputs: [
        {
          output_type: "stream",
          name: "stdout",
          text: "stream from string\n",
        },
        {
          output_type: "execute_result",
          execution_count: 1,
          metadata: {},
          data: {
            "text/plain": "plain string result",
            "text/html": '<p class="nb-html-str">HTML from string</p>',
          },
        },
      ],
    },
    {
      cell_type: "code",
      metadata: {},
      execution_count: 2,
      source: "x = 42",
      outputs: [
        {
          output_type: "stream",
          name: "stdout",
          text: ["stream ", "from slice\n"],
        },
        {
          output_type: "execute_result",
          execution_count: 2,
          metadata: {},
          data: {
            "text/plain": ["plain ", "slice result"],
            "text/html": ['<div class="nb-html-arr">', "<span>HTML from array</span>", "</div>"],
          },
        },
      ],
    },
    {
      cell_type: "code",
      metadata: {},
      execution_count: 3,
      source: ["render_html_only()"],
      outputs: [
        {
          output_type: "execute_result",
          execution_count: 3,
          metadata: {},
          data: {
            "text/html": '<em class="nb-html-only">HTML without plain</em>',
          },
        },
      ],
    },
  ],
});

const assetNotebook = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { language_info: { name: "python" } },
  cells: [
    {
      cell_type: "code",
      metadata: {},
      execution_count: 1,
      source: ["asset_value = 7"],
      outputs: [
        {
          output_type: "execute_result",
          execution_count: 1,
          metadata: {},
          data: {
            "text/html": '<span class="nb-asset-html">From assets</span>',
          },
        },
      ],
    },
  ],
});

let tmp;

const writePage = (slug, shortcode, extraFrontMatter = "") => {
  const dir = join(tmp, "content/learning-paths/org/path", slug);
  mkdirSync(dir, { recursive: true });
  const fm = extraFrontMatter ? `title: ${slug}\n${extraFrontMatter}` : `title: ${slug}`;
  writeFileSync(join(dir, "_index.md"), `---\n${fm}\n---\n\n${shortcode}\n`);
  return dir;
};
const writeJupyterPage = (slug, shortcode) => {
  const dir = writePage(slug, shortcode);
  writeFileSync(join(dir, "nb.ipynb"), sampleNotebook);
};
const readPage = (slug) => {
  const file = join(tmp, "public/learning-paths/org/path", slug, "index.html");
  assert.ok(statSync(file, { throwIfNoEntry: false })?.isFile(), `${slug}/index.html was not built as a file`);
  return readFileSync(file, "utf8");
};
const writeFile = (relPath, content) => {
  const fullPath = join(tmp, "content", relPath);
  mkdirSync(join(fullPath, ".."), { recursive: true });
  writeFileSync(fullPath, content);
};
const readCoursePage = (page) => readFileSync(join(tmp, "public/courses/org/course", page, "index.html"), "utf8");
const isPublished = (page, src) => {
  const url = new URL(src, `${base}courses/org/course/${page}/`).href;
  if (!url.startsWith(base)) return false;
  const target = join(tmp, "public", decodeURIComponent(url.slice(base.length)));
  return statSync(target, { throwIfNoEntry: false })?.isFile() === true;
};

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

const extractAsciinemaPlayers = (html) => {
  const players = [];
  const divRe = /<div\b[^>]*\bclass="hextra-asciinema-player"[^>]*>/g;
  for (const match of html.matchAll(divRe)) {
    const tag = match[0];
    const dataset = {};
    for (const attr of tag.matchAll(/\bdata-([a-z-]+)=(?:"([^"]*)"|'([^']*)')/g)) {
      const key = attr[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      dataset[key] = decodeHtmlAttr(attr[2] ?? attr[3] ?? "");
    }
    players.push({ dataset });
  }
  return players;
};

const runAsciinemaInit = (html) => {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1])
    .filter((code) => code.includes("AsciinemaPlayer.create"));
  assert.equal(scripts.length, 1, "expected exactly one asciinema init script per page");
  const players = extractAsciinemaPlayers(html);
  assert.ok(players.length >= 1, "expected at least one asciinema player element");

  const docListeners = {};
  const created = [];
  const sandbox = {
    document: {
      addEventListener(type, fn) {
        (docListeners[type] ||= []).push(fn);
      },
      querySelectorAll(sel) {
        return sel === ".hextra-asciinema-player" ? players : [];
      },
    },
    AsciinemaPlayer: {
      create(castFile, el, opts) {
        created.push({ castFile, el, opts });
      },
    },
    JSON,
    parseFloat,
  };
  vm.runInNewContext(scripts[0], sandbox);
  for (const fn of docListeners.DOMContentLoaded || []) fn();
  return { players, created };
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
  writePage("asciinema-default", '{{< hextra/asciinema file="demo.cast" >}}');
  writePage("asciinema-markers-empty", '{{< hextra/asciinema file="demo.cast" markers="" >}}');
  writePage("asciinema-markers-labeled", '{{< hextra/asciinema file="demo.cast" markers="1:Intro,5:Demo" >}}');
  writePage("asciinema-markers-numeric", '{{< hextra/asciinema file="demo.cast" markers="1,5.5" >}}');
  writePage(
    "asciinema-markers-mixed-colon",
    '{{< hextra/asciinema file="demo.cast" markers="1:Intro, 5, 10:Step 1: Setup" >}}',
  );
  writePage(
    "asciinema-markers-quotes",
    '{{< hextra/asciinema file="demo.cast" markers=`1:It\'s "live",2:Done` >}}',
  );
  const castData = '{"version": 2, "width": 80, "height": 24}\n';
  writeFile("courses/org/course/_index.md", "---\ntitle: Course\n---\n");
  writeFile("courses/org/course/demo.cast", castData);
  writeFile("courses/org/course/pods/demo.cast", castData);
  writeFile("courses/org/course/pods/diagrams/sub.cast", castData);
  writeFile("courses/org/course/pods/my demo.cast", castData);
  writeFile("courses/org/course/pods/04-own-folder/own.cast", castData);
  writeFile("courses/org/course/bundle/demo.cast", castData);
  writeFile(
    "courses/org/course/pods/_index.md",
    [
      "---",
      "title: Pods section",
      "---",
      "",
      '{{< hextra/asciinema file="demo.cast" >}}',
      '{{< hextra/asciinema file="diagrams/sub.cast" >}}',
      "",
    ].join("\n"),
  );
  writeFile(
    "courses/org/course/pods/01-pods.md",
    [
      "---",
      "title: Pods lesson",
      "---",
      "",
      '{{< hextra/asciinema file="demo.cast" >}}',
      '{{< hextra/asciinema "demo.cast" >}}',
      '{{< hextra/asciinema file="diagrams/sub.cast" >}}',
      '{{< hextra/asciinema file="my demo.cast" >}}',
      "",
    ].join("\n"),
  );
  writeFile(
    "courses/org/course/pods/02-slug.md",
    '---\ntitle: Slugged lesson\nslug: renamed\n---\n\n{{< hextra/asciinema file="demo.cast" >}}\n',
  );
  writeFile(
    "courses/org/course/pods/03-as-written.md",
    [
      "---",
      "title: Paths kept as written",
      "---",
      "",
      '{{< hextra/asciinema file="../demo.cast" >}}',
      '{{< hextra/asciinema file="./../demo.cast" >}}',
      '{{< hextra/asciinema file="diagrams/../../demo.cast" >}}',
      '{{< hextra/asciinema file="/casts/static.cast" >}}',
      '{{< hextra/asciinema file="https://example.com/demo.cast" >}}',
      '{{< hextra/asciinema file="//example.com/demo.cast" >}}',
      '{{< hextra/asciinema file="" >}}',
      "{{< hextra/asciinema >}}",
      "",
    ].join("\n"),
  );
  writeFile(
    "courses/org/course/pods/04-own-folder.md",
    '---\ntitle: Own folder lesson\n---\n\n{{< hextra/asciinema file="own.cast" >}}\n',
  );
  writeFile(
    "courses/org/course/bundle/index.md",
    '---\ntitle: Leaf bundle\n---\n\n{{< hextra/asciinema file="demo.cast" >}}\n',
  );
  writeJupyterPage("jupyter-positional", '{{% hextra/jupyter "nb.ipynb" %}}');
  writeJupyterPage("jupyter-filename", '{{% hextra/jupyter src="nb.ipynb" filename="demo.py" %}}');
  writeJupyterPage("jupyter-filename-empty", '{{% hextra/jupyter src="nb.ipynb" filename="" %}}');
  writeJupyterPage("jupyter-combined", '{{% hextra/jupyter src="nb.ipynb" allowUnsafeHTML=true filename="demo.py" %}}');
  for (const [slug, [params]] of Object.entries(jupyterAllowUnsafe)) {
    const attr = params ? ` ${params}` : "";
    writeJupyterPage(slug, `{{% hextra/jupyter src="nb.ipynb"${attr} %}}`);
  }
  mkdirSync(join(tmp, "assets/notebooks"), { recursive: true });
  writeFileSync(join(tmp, "assets/notebooks/asset-demo.ipynb"), assetNotebook);
  const regularDir = join(tmp, "content/learning-paths/org/path");
  mkdirSync(regularDir, { recursive: true });
  writeFileSync(
    join(regularDir, "jupyter-assets-page.md"),
    '---\ntitle: jupyter-assets-page\n---\n\n{{% hextra/jupyter src="notebooks/asset-demo.ipynb" allowUnsafeHTML=true filename="asset.py" %}}\n',
  );
  const assetsConfig = join(tmp, "assets-mount.json");
  writeFileSync(
    assetsConfig,
    JSON.stringify({
      module: {
        mounts: [
          { source: join(tmp, "content"), target: "content" },
          { source: "data", target: "data" },
          { source: "layouts", target: "layouts" },
          { source: "i18n", target: "i18n" },
          { source: "archetypes", target: "archetypes" },
          { source: "assets", target: "assets" },
          { source: "static", target: "static" },
          { source: join(tmp, "assets"), target: "assets" },
        ],
      },
    }),
  );
  execFileSync(
    "hugo",
    [
      "--config",
      `hugo.yaml,${assetsConfig}`,
      "-e",
      "dev",
      "--logLevel",
      "error",
      "--baseURL",
      base,
      "--destination",
      join(tmp, "public"),
    ],
    {
      cwd: root,
      stdio: "inherit",
    },
  );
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

test("hextra/asciinema omits data-markers when markers is omitted or empty", () => {
  for (const slug of ["asciinema-default", "asciinema-markers-empty"]) {
    const page = readPage(slug);
    assert.ok(!page.includes("data-markers="), `${slug} should not emit data-markers`);
    const { created } = runAsciinemaInit(page);
    assert.equal(created.length, 1);
    assert.equal(created[0].opts.markers, undefined);
  }
});

test("hextra/asciinema serializes labeled markers as nested [time, label] pairs", () => {
  const { created } = runAsciinemaInit(readPage("asciinema-markers-labeled"));
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].opts.markers, [
    [1, "Intro"],
    [5, "Demo"],
  ]);
});

test("hextra/asciinema serializes standalone numeric markers", () => {
  const { created } = runAsciinemaInit(readPage("asciinema-markers-numeric"));
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].opts.markers, [1, 5.5]);
});

test("hextra/asciinema preserves mixed markers and colons inside labels", () => {
  const { created } = runAsciinemaInit(readPage("asciinema-markers-mixed-colon"));
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].opts.markers, [
    [1, "Intro"],
    5,
    [10, "Step 1: Setup"],
  ]);
});

test("hextra/asciinema preserves quotes inside marker labels", () => {
  const { created } = runAsciinemaInit(readPage("asciinema-markers-quotes"));
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].opts.markers, [
    [1, 'It\'s "live"'],
    [2, "Done"],
  ]);
});

test("hextra/asciinema resolves files placed next to a non-bundle page", () => {
  const { created } = runAsciinemaInit(readCoursePage("pods/01-pods"));
  const files = created.map((c) => c.castFile);
  assert.deepEqual(files, ["../demo.cast", "../demo.cast", "../diagrams/sub.cast", "../my demo.cast"]);
  for (const file of files) {
    assert.ok(isPublished("pods/01-pods", file), `pods/01-pods: ${file} should point to a published file`);
  }

  const slugged = runAsciinemaInit(readCoursePage("pods/renamed")).created.map((c) => c.castFile);
  assert.deepEqual(slugged, ["../demo.cast"]);
  assert.ok(isPublished("pods/renamed", slugged[0]), `pods/renamed: ${slugged[0]} should point to a published file`);
});

test("hextra/asciinema keeps section pages and leaf bundles working", () => {
  const sectionFiles = runAsciinemaInit(readCoursePage("pods")).created.map((c) => c.castFile);
  assert.equal(sectionFiles.length, 2);
  for (const file of sectionFiles) {
    assert.ok(isPublished("pods", file), `pods: ${file} should point to a published file`);
  }

  const bundleFiles = runAsciinemaInit(readCoursePage("bundle")).created.map((c) => c.castFile);
  assert.equal(bundleFiles.length, 1);
  assert.ok(isPublished("bundle", bundleFiles[0]), `bundle: ${bundleFiles[0]} should point to a published file`);
});

test("hextra/asciinema resolves files in a folder named like the page", () => {
  const files = runAsciinemaInit(readCoursePage("pods/04-own-folder")).created.map((c) => c.castFile);
  assert.deepEqual(files, ["own.cast"]);
  assert.ok(isPublished("pods/04-own-folder", files[0]), `pods/04-own-folder: ${files[0]} should point to a published file`);
});

test("hextra/asciinema preserves parent-relative, root-relative, remote, protocol-relative, and empty paths", () => {
  const files = runAsciinemaInit(readCoursePage("pods/03-as-written")).created.map((c) => c.castFile);
  assert.deepEqual(files, [
    "../demo.cast",
    "./../demo.cast",
    "diagrams/../../demo.cast",
    "/academy/casts/static.cast",
    "https://example.com/demo.cast",
    "//example.com/demo.cast",
    "",
    "",
  ]);
});

test("hextra/asciinema preserves invalid percent-escape paths without failing the build", () => {
  const isolated = mkdtempSync(join(tmpdir(), "shortcodes-escape-"));
  try {
    mkdirSync(join(isolated, "content/courses/org/course/pods"), { recursive: true });
    writeFileSync(join(isolated, "content/courses/org/course/_index.md"), "---\ntitle: Course\n---\n");
    writeFileSync(
      join(isolated, "content/courses/org/course/pods/bad-escape.md"),
      '---\ntitle: Bad escape\n---\n\n{{< hextra/asciinema file="a%zz.cast" >}}\n',
    );
    execFileSync(
      "hugo",
      ["-e", "dev", "--logLevel", "error", "--baseURL", base, "--contentDir", join(isolated, "content"), "--destination", join(isolated, "public")],
      { cwd: root, stdio: "pipe" },
    );
    const html = readFileSync(join(isolated, "public/courses/org/course/pods/bad-escape/index.html"), "utf8");
    const files = runAsciinemaInit(html).created.map((c) => c.castFile);
    assert.deepEqual(files, ["a%zz.cast"]);
  } finally {
    rmSync(isolated, { recursive: true, force: true });
  }
});

const assertJupyterBaseOutput = (page, slug) => {
  assert.ok(page.includes("Notebook Demo"), `${slug}: markdown heading rendered`);
  assert.ok(page.includes("Notebook intro text."), `${slug}: markdown body rendered`);
  assert.ok(page.includes('class="hextra-jupyter-code-cell'), `${slug}: code cell rendered`);
  assert.ok(page.includes('class="hextra-jupyter-outputs'), `${slug}: outputs container rendered`);
  assert.ok(page.includes("stream from string"), `${slug}: string stream output rendered`);
  assert.ok(page.includes("stream from slice"), `${slug}: slice stream output rendered`);
  assert.ok(page.includes("plain string result"), `${slug}: string text/plain output rendered`);
  assert.ok(page.includes("plain slice result"), `${slug}: slice text/plain output rendered`);
  assert.ok(!page.includes('<pre class="mb-0 p-1"></pre>'), `${slug}: omitted text/plain does not emit empty <pre>`);
  assert.ok(!page.includes("6011232"), `${slug}: string text/html is not mangled into ASCII codes`);
};

test("hextra/jupyter positional call renders cells without filename or raw HTML", () => {
  const page = readPage("jupyter-positional");
  assertJupyterBaseOutput(page, "jupyter-positional");
  assert.ok(!page.includes('filename="'), "positional call omits filename attribute");
  assert.ok(!page.includes("nb-html-str"), "positional call hides string HTML output");
  assert.ok(!page.includes("nb-html-arr"), "positional call hides array HTML output");
  assert.ok(!page.includes("nb-html-only"), "positional call hides HTML-only output");
});

test("hextra/jupyter named src and filename sets code block filename attribute", () => {
  const page = readPage("jupyter-filename");
  assertJupyterBaseOutput(page, "jupyter-filename");
  assert.ok(page.includes('<div class="highlight" filename="demo.py">'), "filename attribute emitted on code block");
  assert.ok(!page.includes("nb-html-str"), "raw HTML stays off when allowUnsafeHTML is omitted");

  const emptyFilename = readPage("jupyter-filename-empty");
  assertJupyterBaseOutput(emptyFilename, "jupyter-filename-empty");
  assert.ok(!emptyFilename.includes('filename=""'), "empty filename does not emit empty filename attribute");
});

for (const [slug, [params, expectedOn]] of Object.entries(jupyterAllowUnsafe)) {
  test(`hextra/jupyter allowUnsafeHTML ${params || "omitted"}`, () => {
    const page = readPage(slug);
    assertJupyterBaseOutput(page, slug);
    assert.equal(page.includes('<p class="nb-html-str">HTML from string</p>'), expectedOn, "string text/html");
    assert.equal(
      page.includes('<div class="nb-html-arr"><span>HTML from array</span></div>'),
      expectedOn,
      "array text/html",
    );
    assert.equal(
      page.includes('<em class="nb-html-only">HTML without plain</em>'),
      expectedOn,
      "text/html when text/plain is omitted",
    );
  });
}

test("hextra/jupyter combines src, allowUnsafeHTML, and filename in bundles and regular pages from assets", () => {
  const combined = readPage("jupyter-combined");
  assertJupyterBaseOutput(combined, "jupyter-combined");
  assert.ok(combined.includes('<div class="highlight" filename="demo.py">'), "combined call emits filename");
  assert.ok(combined.includes('<p class="nb-html-str">HTML from string</p>'), "combined call renders string HTML");
  assert.ok(combined.includes('<em class="nb-html-only">HTML without plain</em>'), "combined call renders HTML without plain");

  const assetPage = readPage("jupyter-assets-page");
  assert.ok(assetPage.includes('class="hextra-jupyter-code-cell'), "regular page renders notebook from assets/");
  assert.ok(assetPage.includes('<div class="highlight" filename="asset.py">'), "regular page emits filename");
  assert.ok(assetPage.includes('<span class="nb-asset-html">From assets</span>'), "regular page renders raw HTML");
  assert.ok(!assetPage.includes("60115112"), "regular page string text/html is not mangled into ASCII codes");
});

const runBrokenJupyterBuild = (shortcode) => {
  const errTmp = mkdtempSync(join(tmpdir(), "shortcodes-jupyter-err-"));
  try {
    const dir = join(errTmp, "content/learning-paths/org/path/broken");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "_index.md"), `---\ntitle: broken\n---\n\n${shortcode}\n`);
    const res = spawnSync(
      "hugo",
      ["-e", "dev", "--logLevel", "error", "--contentDir", join(errTmp, "content"), "--destination", join(errTmp, "public")],
      { cwd: root, encoding: "utf8" },
    );
    return { status: res.status, output: `${res.stdout ?? ""}\n${res.stderr ?? ""}` };
  } finally {
    rmSync(errTmp, { recursive: true, force: true });
  }
};

test("hextra/jupyter missing path reports a clean errorf without indexing empty data", () => {
  for (const shortcode of [
    "{{% hextra/jupyter allowUnsafeHTML=true %}}",
    '{{% hextra/jupyter src="" allowUnsafeHTML=true %}}',
    "{{% hextra/jupyter %}}",
  ]) {
    const { status, output } = runBrokenJupyterBuild(shortcode);
    assert.notEqual(status, 0, `${shortcode}: Hugo build must fail`);
    assert.match(output, /hextra\/jupyter.*src/i, `${shortcode}: should mention hextra/jupyter and src`);
    assert.ok(!output.includes("Local resource not found"), `${shortcode}: should not fall through to resource lookup`);
    assert.doesNotMatch(
      output,
      /error calling index|cannot index|execute of template failed/i,
      `${shortcode}: should not crash indexing empty data`,
    );
  }
});

test("hextra/jupyter missing resource reports not found without secondary index crash", () => {
  const { status, output } = runBrokenJupyterBuild('{{% hextra/jupyter src="missing.ipynb" %}}');
  assert.notEqual(status, 0, "missing notebook must fail the build");
  assert.ok(output.includes("Local resource not found: missing.ipynb"), "reports missing local resource");
  assert.doesNotMatch(
    output,
    /error calling index|cannot index|execute of template failed/i,
    "does not crash indexing empty data after errorf",
  );
});
