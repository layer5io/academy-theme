// Creates a page from each archetype in an empty content folder and builds it with this theme.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../..", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "archetypes-"));
const hugo = (...args) => promisify(execFile)("hugo", args, { cwd: root });

const course = "learning-paths/org/path/course";
const sections = {
  certification: "certifications/org/certification",
  challenge: "challenges/org/challenge",
  "learning-path": "learning-paths/org/path",
  course,
  module: `${course}/module`,
};

// JSON is valid YAML, so it can be used as the front matter.
const writePage = (file, frontMatter) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `---\n${JSON.stringify(frontMatter)}\n---\n`);
};

after(() => rmSync(tmp, { recursive: true, force: true }));

describe("a page created from the archetype builds", { concurrency: true }, () => {
  for (const { name: kind } of readdirSync(join(root, "archetypes")).map(parse)) {
    test(kind, async () => {
      const content = join(tmp, kind, "content");
      const site = join(tmp, kind, "public");
      const page = sections[kind] ?? `${course}/${kind}`;
      mkdirSync(content, { recursive: true });

      // Labs and tests need a course. An optional test cannot be the only test in it, and only one test can be final.
      if (!sections[kind]) {
        writePage(join(content, course, "_index.md"), { title: "Course", type: "course" });
        writePage(join(content, course, "exam.md"), {
          title: "Exam",
          type: "test",
          final: kind !== "final-test",
          questions: [{ id: "q1", text: "Question", type: "short-answer", marks: 1, correctAnswer: "a" }],
        });
      }

      await hugo("new", "content", "-k", kind, `${page}${sections[kind] ? "/_index" : ""}.md`, "--contentDir", content);
      await hugo("-e", "dev", "-D", "--logLevel", "error", "--contentDir", content, "--destination", site);
      assert.ok(existsSync(join(site, page, "index.html")), `${page} was not built`);
    });
  }
});
