// Builds a minimal multi-section site with this theme and checks the pagination links rendered by pager.html.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
let tmp;

const writePage = (relPath, frontMatter, body = "") => {
  const filePath = join(tmp, "content", relPath);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `---\n${JSON.stringify(frontMatter)}\n---\n${body}\n`);
};

const readBuiltPage = (relPath) => {
  const filePath = join(tmp, "public", relPath, "index.html");
  assert.ok(statSync(filePath).isFile(), `${relPath}/index.html was not built as a file`);
  return readFileSync(filePath, "utf8");
};

const getPagerLinks = (html) => {
  const prevMatch = html.match(/class="pagination-nav__link pagination-nav__link--prev"\s+href="([^"]+)"/);
  const nextMatch = html.match(/class="pagination-nav__link pagination-nav__link--next"\s+href="([^"]+)"/);
  return {
    prev: prevMatch ? prevMatch[1] : null,
    next: nextMatch ? nextMatch[1] : null,
  };
};

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "pager-"));

  writePage("_index.md", { title: "Home" });
  writePage("courses/_index.md", { title: "Courses", weight: 1 });
  writePage("courses/org/_index.md", { title: "Org", weight: 1 });

  writePage("courses/org/course-a/_index.md", { title: "Course A", type: "course", weight: 1 });
  writePage("courses/org/course-a/page-1.md", { title: "Course A Page 1", weight: 1 });

  writePage("courses/org/course-b/_index.md", { title: "Course B", type: "course", weight: 2 });
  writePage("courses/org/course-b/page-1.md", { title: "Course B Page 1", weight: 1 });
  writePage("courses/org/course-b/lab-1.md", { title: "Course B Lab 1", type: "lab", weight: 2 });
  writePage("courses/org/course-b/page-2.md", { title: "Course B Page 2", weight: 3 });
  writePage("courses/org/course-b/hidden-last.md", { title: "Hidden Trailing Page", weight: 4, hidden: true });

  writePage("courses/org/course-a/no-pager.md", { title: "No Pager", weight: 2, disableNextPrev: true });

  execFileSync(
    "hugo",
    ["-e", "dev", "--logLevel", "error", "--contentDir", join(tmp, "content"), "--destination", join(tmp, "public")],
    { cwd: root, stdio: "inherit" },
  );
});

after(() => rmSync(tmp, { recursive: true, force: true }));

test("last visible page has Previous link and no Next link", () => {
  const { prev, next } = getPagerLinks(readBuiltPage("courses/org/course-b/page-2"));
  assert.equal(prev, "/academy/courses/org/course-b/lab-1/");
  assert.equal(next, null);
});

test("middle content page links to adjacent Previous and Next pages", () => {
  const { prev, next } = getPagerLinks(readBuiltPage("courses/org/course-b/page-1"));
  assert.equal(prev, "/academy/courses/org/course-b/");
  assert.equal(next, "/academy/courses/org/course-b/lab-1/");
});

test("lab page links to adjacent Previous and Next pages", () => {
  const { prev, next } = getPagerLinks(readBuiltPage("courses/org/course-b/lab-1"));
  assert.equal(prev, "/academy/courses/org/course-b/page-1/");
  assert.equal(next, "/academy/courses/org/course-b/page-2/");
});

test("section list page links across sections accurately", () => {
  const { prev, next } = getPagerLinks(readBuiltPage("courses/org/course-b"));
  assert.equal(prev, "/academy/courses/org/course-a/no-pager/");
  assert.equal(next, "/academy/courses/org/course-b/page-1/");
});

test("hidden page excluded from traversal gets no pagination links", () => {
  const { prev, next } = getPagerLinks(readBuiltPage("courses/org/course-b/hidden-last"));
  assert.equal(prev, null);
  assert.equal(next, null);
});

test("page with disableNextPrev omits both Previous and Next links", () => {
  const { prev, next } = getPagerLinks(readBuiltPage("courses/org/course-a/no-pager"));
  assert.equal(prev, null);
  assert.equal(next, null);
});

test("trailing section page has no Next link in HTML and print outputs", () => {
  const sectionTmp = mkdtempSync(join(tmpdir(), "pager-section-"));
  try {
    const write = (relPath, frontMatter, body = "") => {
      const filePath = join(sectionTmp, "content", relPath);
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(filePath, `---\n${JSON.stringify(frontMatter)}\n---\n${body}\n`);
    };

    write("_index.md", { title: "Home" });
    write("courses/_index.md", { title: "Courses", weight: 1 });
    write("courses/org/_index.md", { title: "Org", weight: 1 });
    write("courses/org/course-a/_index.md", { title: "Course A", type: "course", weight: 1 });
    write("courses/org/course-c/_index.md", { title: "Course C", type: "course", weight: 2 });

    execFileSync(
      "hugo",
      ["-e", "dev", "--logLevel", "error", "--contentDir", join(sectionTmp, "content"), "--destination", join(sectionTmp, "public")],
      { cwd: root, stdio: "inherit" },
    );

    const htmlPath = join(sectionTmp, "public", "courses/org/course-c/index.html");
    const printPath = join(sectionTmp, "public", "_print/courses/org/course-c/index.html");
    assert.ok(statSync(htmlPath).isFile(), "courses/org/course-c/index.html was not built as a file");
    assert.ok(statSync(printPath).isFile(), "_print/courses/org/course-c/index.html was not built as a file");

    const htmlLinks = getPagerLinks(readFileSync(htmlPath, "utf8"));
    assert.equal(htmlLinks.prev, "/academy/courses/org/course-a/");
    assert.equal(htmlLinks.next, null);

    const printLinks = getPagerLinks(readFileSync(printPath, "utf8"));
    assert.equal(printLinks.next, null);
  } finally {
    rmSync(sectionTmp, { recursive: true, force: true });
  }
});
