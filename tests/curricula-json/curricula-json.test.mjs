// Builds one learning path with a course per case below and checks the front matter values in the generated JSON.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

const camelCase = (value) => ({ prerequisiteKnowledge: value, relatedResources: value, additionalAttributes: value });
const snakeCase = (value) => ({ prerequisite_knowledge: value, related_resources: value, additional_attributes: value });
const list = [{ title: "Current" }];
const oldList = [{ title: "Old" }];

const cases = {
  "camel-case": { keys: camelCase(list), expected: list },
  "snake-case": { keys: snakeCase(list), expected: list },
  "empty-camel-case": { keys: camelCase([]), expected: [] },
  "empty-snake-case": { keys: snakeCase([]), expected: [] },
  "empty-camel-case-with-old-snake-case": { keys: { ...camelCase([]), ...snakeCase(oldList) }, expected: [] },
  "camel-case-with-old-snake-case": { keys: { ...camelCase(list), ...snakeCase(oldList) }, expected: list },
  "no-keys": { keys: {}, expected: null },
};

let tmp;
let learningPaths;

// JSON is valid YAML, so it can be used as the front matter.
const writePage = (dir, frontMatter) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "_index.md"), `---\n${JSON.stringify(frontMatter)}\n---\n`);
};

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "curricula-json-"));
  const org = join(tmp, "content/learning-paths/org");
  writePage(org, { title: "Org" });
  for (const [slug, { keys }] of Object.entries(cases)) {
    writePage(join(org, slug), { title: slug, type: "learning-path", level: "beginner", ...keys });
    writePage(join(org, slug, "course"), { title: "Course", type: "course", weight: 3, ...keys });
  }

  const site = join(tmp, "public");
  execFileSync("hugo", ["-e", "dev", "--logLevel", "error", "--contentDir", join(tmp, "content"), "--destination", site], {
    cwd: root,
    stdio: "inherit",
  });
  const { data } = JSON.parse(readFileSync(join(site, "learning-paths/org/index.json"), "utf8"));
  learningPaths = Object.fromEntries(data.map(({ slug, metadata }) => [slug, metadata]));
});

after(() => rmSync(tmp, { recursive: true, force: true }));

for (const [slug, { expected }] of Object.entries(cases)) {
  test(`${slug}: learning path`, () => {
    const { prerequisiteKnowledge, relatedResources, additionalAttributes } = learningPaths[slug];
    assert.deepEqual({ prerequisiteKnowledge, relatedResources, additionalAttributes }, camelCase(expected));
  });

  test(`${slug}: course`, () => {
    const { prerequisiteKnowledge, relatedResources } = learningPaths[slug].children[0];
    assert.deepEqual([prerequisiteKnowledge, relatedResources], [expected, expected]);
  });
}

test("the course weight is read from weight", () => {
  for (const [slug, { children }] of Object.entries(learningPaths)) {
    assert.equal(children[0].weight, 3, slug);
  }
});
