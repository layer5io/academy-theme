// Builds one page per parameter value with this theme and checks that "false" turns a shortcode option off.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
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

let tmp;

const writePage = (slug, shortcode, extraFrontMatter = "") => {
  const dir = join(tmp, "content/learning-paths/org/path", slug);
  mkdirSync(dir, { recursive: true });
  const fm = extraFrontMatter ? `title: ${slug}\n${extraFrontMatter}` : `title: ${slug}`;
  writeFileSync(join(dir, "_index.md"), `---\n${fm}\n---\n\n${shortcode}\n`);
};
const writeFile = (relPath, content) => {
  const fullPath = join(tmp, "content", relPath);
  mkdirSync(join(fullPath, ".."), { recursive: true });
  writeFileSync(fullPath, content);
};
const readPage = (slug) => readFileSync(join(tmp, "public/learning-paths/org/path", slug, "index.html"), "utf8");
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
  execFileSync("hugo", ["-e", "dev", "--logLevel", "error", "--baseURL", base, "--contentDir", join(tmp, "content"), "--destination", join(tmp, "public")], {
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

describe("meshery-design-embed script URL resolution", () => {
  const base = "http://localhost/academy/";
  let embedTmp;
  let embedSite;
  let rootBaseSite;

  const writeFile = (relPath, contents = "") => {
    const full = join(embedTmp, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, contents);
  };

  const readEmbedScripts = (siteDir, page) => {
    const html = readFileSync(join(siteDir, "courses/org/course", page, "index.html"), "utf8");
    return [...html.matchAll(/<script\b[^>]*\bsrc="([^"]*)"[^>]*\btype="module"[^>]*>/g)].map((m) => m[1]);
  };

  const isPublished = (siteDir, baseUrl, page, src) => {
    const url = new URL(src, `${baseUrl}courses/org/course/${page}/`);
    const pathUrl = `${url.origin}${url.pathname}`;
    if (!pathUrl.startsWith(baseUrl)) return false;
    const target = join(siteDir, decodeURIComponent(pathUrl.slice(baseUrl.length)));
    return statSync(target, { throwIfNoEntry: false })?.isFile() === true;
  };

  before(() => {
    embedTmp = mkdtempSync(join(tmpdir(), "embed-urls-"));
    embedSite = join(embedTmp, "public");
    rootBaseSite = join(embedTmp, "public-root");

    writeFile("static/designs/root.js", "export default 1;\n");
    writeFile("static/designs/my root.js", "export default 2;\n");
    writeFile("extra.yaml", `staticDir:\n  - static\n  - ${JSON.stringify(join(embedTmp, "static"))}\n`);

    writeFile("content/courses/org/course/_index.md", '---\ntitle: "Course"\ntype: "course"\n---\n');
    writeFile("content/courses/org/course/parent.js", "export default 0;\n");
    writeFile("content/courses/org/course/pods/embed.js", "export default 1;\n");
    writeFile("content/courses/org/course/pods/diagrams/sub.js", "export default 2;\n");
    writeFile("content/courses/org/course/pods/my embed.js", "export default 3;\n");
    writeFile("content/courses/org/course/pods/04-own-folder/own.js", "export default 4;\n");
    writeFile("content/courses/org/course/bundle/embed.js", "export default 5;\n");

    writeFile(
      "content/courses/org/course/pods/_index.md",
      [
        "---",
        'title: "Pods section"',
        "---",
        '{{< meshery-design-embed id="d-sec-1" src="embed.js" >}}',
        '{{< meshery-design-embed id="d-sec-2" src="/designs/root.js" >}}',
      ].join("\n"),
    );

    writeFile(
      "content/courses/org/course/pods/01-pods.md",
      [
        "---",
        'title: "Pods lesson"',
        "---",
        '{{< meshery-design-embed id="d-1" src="embed.js" >}}',
        '{{< meshery-design-embed id="d-2" src="./embed.js" >}}',
        '{{< meshery-design-embed id="d-3" src="diagrams/sub.js" >}}',
        '{{< meshery-design-embed id="d-4" src="my embed.js" >}}',
        '{{< meshery-design-embed id="d-5" src="embed.js?v=1" >}}',
        '{{< meshery-design-embed id="d-6" src="/designs/root.js" >}}',
        '{{< meshery-design-embed id="d-7" src="/designs/my root.js" >}}',
        '{{< meshery-design-embed id="d-8" src="/designs/root.js?v=1" >}}',
      ].join("\n"),
    );

    writeFile(
      "content/courses/org/course/pods/02-slug.md",
      [
        "---",
        'title: "Slugged lesson"',
        'slug: "renamed"',
        "---",
        '{{< meshery-design-embed id="d-slug-1" src="embed.js" >}}',
        '{{< meshery-design-embed id="d-slug-2" src="/designs/root.js" >}}',
      ].join("\n"),
    );

    writeFile(
      "content/courses/org/course/pods/04-own-folder.md",
      [
        "---",
        'title: "Own folder lesson"',
        "---",
        '{{< meshery-design-embed id="d-own-1" src="own.js" >}}',
      ].join("\n"),
    );

    writeFile(
      "content/courses/org/course/bundle/index.md",
      [
        "---",
        'title: "Bundle lesson"',
        "---",
        '{{< meshery-design-embed id="d-b-1" src="embed.js" >}}',
        '{{< meshery-design-embed id="d-b-2" src="/designs/root.js" >}}',
      ].join("\n"),
    );

    writeFile(
      "content/courses/org/course/pods/03-as-written.md",
      [
        "---",
        'title: "As written paths"',
        "---",
        '{{< meshery-design-embed id="d-aw-1" src="../parent.js" >}}',
        '{{< meshery-design-embed id="d-aw-2" src="./../parent.js" >}}',
        '{{< meshery-design-embed id="d-aw-3" src="diagrams/../../parent.js" >}}',
        '{{< meshery-design-embed id="d-aw-4" src="https://example.com/embed.js" >}}',
        '{{< meshery-design-embed id="d-aw-5" src="//example.com/embed.js" >}}',
        '{{< meshery-design-embed id="d-aw-6" src="///example.com/embed.js" >}}',
        '{{< meshery-design-embed id="d-aw-7" src="a%zz.js" >}}',
        '{{< meshery-design-embed id="d-aw-8" src="" >}}',
        '{{< meshery-design-embed id="d-aw-9" >}}',
      ].join("\n"),
    );

    const commonArgs = [
      "-e",
      "dev",
      "--logLevel",
      "error",
      "--config",
      `hugo.yaml,${join(embedTmp, "extra.yaml")}`,
      "--contentDir",
      join(embedTmp, "content"),
    ];
    execFileSync("hugo", [...commonArgs, "--baseURL", base, "--destination", embedSite], {
      cwd: root,
      stdio: "inherit",
    });
    execFileSync("hugo", [...commonArgs, "--baseURL", "http://localhost/", "--destination", rootBaseSite], {
      cwd: root,
      stdio: "inherit",
    });
  });

  after(() => rmSync(embedTmp, { recursive: true, force: true }));

  test("resolves files next to a non-bundle page and static root-relative paths under /academy/", () => {
    const scripts = readEmbedScripts(embedSite, "pods/01-pods");
    assert.deepEqual(scripts, [
      "../embed.js",
      ".././embed.js",
      "../diagrams/sub.js",
      "../my%20embed.js",
      "../embed.js?v=1",
      "/academy/designs/root.js",
      "/academy/designs/my%20root.js",
      "/academy/designs/root.js?v=1",
    ]);
    for (const src of scripts) {
      assert.ok(isPublished(embedSite, base, "pods/01-pods", src), `missing published file for ${src}`);
    }

    const slugScripts = readEmbedScripts(embedSite, "pods/renamed");
    assert.deepEqual(slugScripts, ["../embed.js", "/academy/designs/root.js"]);
    for (const src of slugScripts) {
      assert.ok(isPublished(embedSite, base, "pods/renamed", src), `missing published file for ${src}`);
    }
  });

  test("keeps section, leaf bundle, own-folder, and root-baseURL scripts working", () => {
    for (const [page, expected] of [
      ["pods", ["embed.js", "/academy/designs/root.js"]],
      ["bundle", ["embed.js", "/academy/designs/root.js"]],
      ["pods/04-own-folder", ["own.js"]],
    ]) {
      const scripts = readEmbedScripts(embedSite, page);
      assert.deepEqual(scripts, expected, page);
      for (const src of scripts) {
        assert.ok(isPublished(embedSite, base, page, src), `${page}: missing published file for ${src}`);
      }
    }

    const rootScripts = readEmbedScripts(rootBaseSite, "pods/renamed");
    assert.deepEqual(rootScripts, ["../embed.js", "/designs/root.js"]);
    for (const src of rootScripts) {
      assert.ok(isPublished(rootBaseSite, "http://localhost/", "pods/renamed", src), `root baseURL missing ${src}`);
    }
  });

  test("preserves parent-relative, remote, protocol-relative, bad-escape, empty, and omitted src values", () => {
    assert.deepEqual(readEmbedScripts(embedSite, "pods/03-as-written"), [
      "../parent.js",
      "./../parent.js",
      "diagrams/../../parent.js",
      "https://example.com/embed.js",
      "//example.com/embed.js",
      "///example.com/embed.js",
      "a%25zz.js",
      "",
      "",
    ]);
  });
});
