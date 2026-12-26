// Builds one page per parameter value with this theme and checks that "false" turns a shortcode option off.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

// The parameters as they are written in the shortcode call, and whether the option should be on.
const video = {
  "video-none": ["", false],
  "video-true": ['muted="true" autoplay="true" loop="true"', true],
  "video-false": ['muted="false" autoplay="false" loop="false"', false],
  "video-unquoted-true": ["muted=true autoplay=true loop=true", true],
  "video-unquoted-false": ["muted=false autoplay=false loop=false", false],
};
const embed = {
  "embed-none": ["", true],
  "embed-true": ['showOpenLink="true"', true],
  "embed-false": ['showOpenLink="false"', false],
  "embed-unquoted-false": ["showOpenLink=false", false],
};

let tmp;

const writePage = (slug, shortcode) => {
  const dir = join(tmp, "content/learning-paths/org/path", slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "_index.md"), `---\ntitle: ${slug}\n---\n\n${shortcode}\n`);
};
const readPage = (slug) => readFileSync(join(tmp, "public/learning-paths/org/path", slug, "index.html"), "utf8");

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "shortcodes-"));
  for (const [slug, [params]] of Object.entries(video)) {
    writePage(slug, `{{< local-video src="/demo.mp4" ${params} >}}`);
  }
  for (const [slug, [params]] of Object.entries(embed)) {
    writePage(slug, `{{< meshery-design-embed id="embedded-design-1" src="embed.js" ${params} >}}`);
  }
  execFileSync("hugo", ["-e", "dev", "--logLevel", "error", "--contentDir", join(tmp, "content"), "--destination", join(tmp, "public")], {
    cwd: root,
    stdio: "inherit",
  });
});

after(() => rmSync(tmp, { recursive: true, force: true }));

for (const [slug, [params, on]] of Object.entries(video)) {
  test(`local-video ${params || "without options"}`, () => {
    const [tag] = readPage(slug).match(/<video[^>]*>/);
    for (const option of ["muted", "autoplay", "loop"]) {
      assert.equal(new RegExp(`\\s${option}[\\s>]`).test(tag), on, `${option} in ${tag}`);
    }
  });
}

for (const [slug, [params, on]] of Object.entries(embed)) {
  test(`meshery-design-embed ${params || "without options"}`, () => {
    const page = readPage(slug);
    assert.ok(page.includes('id="embedded-design-1"'), "the design is embedded");
    assert.equal(page.includes("/catalog/content/design/1"), on, "Open Design link");
  });
}
