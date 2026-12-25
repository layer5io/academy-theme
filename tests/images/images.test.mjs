// Builds the pages in ./content with this theme and checks where their images and videos point.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const base = "http://localhost/academy/";
let site;

before(() => {
  site = mkdtempSync(join(tmpdir(), "images-"));
  execFileSync("hugo", ["-e", "dev", "--logLevel", "error", "--baseURL", base, "--contentDir", "tests/images/content", "--destination", site], {
    cwd: root,
    stdio: "inherit",
  });
});

after(() => rmSync(site, { recursive: true, force: true }));

// Sources of the images and videos in a page, by alt text ("video" for videos).
const readSources = (page) => {
  const html = readFileSync(join(site, "courses/org/course", page, "index.html"), "utf8");
  const tags = html.match(/<(?:img|video)\b[^>]*\bsrc="[^>]*>/g) ?? [];
  return Object.fromEntries(tags.map((tag) => [tag.match(/\balt="([^"]*)"/)?.[1] ?? "video", tag.match(/\bsrc="([^"]*)"/)[1]]));
};

// Whether a browser on that page gets a file that the build published.
const isPublished = (page, src) => {
  const url = new URL(src, `${base}courses/org/course/${page}/`).href;
  if (!url.startsWith(base)) return false;
  const target = join(site, decodeURIComponent(url.slice(base.length)));
  return statSync(target, { throwIfNoEntry: false })?.isFile() === true;
};

const assertPublished = (page, names) => {
  const sources = readSources(page);
  for (const name of names) {
    assert.ok(sources[name], `${page}: "${name}" is not in the page`);
    assert.ok(isPublished(page, sources[name]), `${page}: "${name}" points to a missing file: ${sources[name]}`);
  }
};

const markdown = ["same folder", "subfolder", "space in the name"];

test("Markdown images next to a page load", () => {
  assertPublished("pods/01-pods", markdown);
  assertPublished("pods/renamed", ["same folder"]);
});

for (const name of ["image shortcode", "video", "card shortcode"]) {
  test(`${name}: a file next to a page loads`, () => assertPublished("pods/01-pods", [name]));
}

test("files in section pages and leaf bundles still load", () => {
  assertPublished("pods", [...markdown, "image shortcode", "video", "card shortcode"]);
  assertPublished("bundle", ["same folder"]);
});

test("files in a folder named like the page still load", () => {
  assertPublished("pods/04-own-folder", ["own folder", "image shortcode", "video", "card shortcode"]);
});

test("other paths stay as written", () => {
  const sources = readSources("pods/03-as-written");
  delete sources["academy-image-modal-pic"];

  assert.deepEqual(sources, {
    parent: "../logo.png",
    "parent after a dot": "./../logo.png",
    "parent after a folder": "diagrams/../../logo.png",
    root: "/images/logo.png",
    remote: "https://example.com/logo.png",
    "other host": "//example.com/logo.png",
    data: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
    "bad escape": "a%25zz.png",
    "root in the shortcode": "/images/logo.png",
  });
});
