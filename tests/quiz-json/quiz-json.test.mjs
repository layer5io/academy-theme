// Builds the quizzes and labs in ./content with this theme and checks the generated index.json and index.html files.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
let site;

before(() => {
  site = mkdtempSync(join(tmpdir(), "quiz-json-"));
  execFileSync("hugo", ["-e", "dev", "--logLevel", "error", "--contentDir", "tests/quiz-json/content", "--destination", site], {
    cwd: root,
    stdio: "inherit",
  });
});

after(() => rmSync(site, { recursive: true, force: true }));

const read = (...path) => readFileSync(join(site, ...path), "utf8");
const readQuiz = (name) => JSON.parse(read("courses/org/course", name, "index.json"));

// Text of the option that correctAnswer points to.
const answerText = ({ options, correctAnswer }) => options.find(({ id }) => id === correctAnswer)?.text;

test("unquoted 0 and false are kept", () => {
  const quiz = readQuiz("zero-and-false");
  const [text, answerZero, answerFalse, optionId] = quiz.questions;

  assert.equal(quiz.passPercentage, 0);
  assert.equal(quiz.maxAttempts, 0);
  assert.equal(text.text, "0");
  assert.deepEqual(text.options.map((option) => option.text), ["false", "0"]);
  assert.equal(text.explanation, "0");
  assert.equal(answerZero.explanation, "false");
  assert.equal(answerZero.correctAnswer, "0");
  assert.equal(answerFalse.correctAnswer, "false");
  assert.equal(answerText(optionId), "right");
});

test("unquoted 0 and false are kept in snake_case keys", () => {
  const quiz = readQuiz("snake-case");

  assert.equal(quiz.passPercentage, 0);
  assert.equal(quiz.maxAttempts, 0);
  assert.deepEqual(quiz.questions.map((question) => question.correctAnswer), ["0", "false"]);
});

test("isCorrect wins over an unquoted correctAnswer", () => {
  assert.equal(answerText(readQuiz("zero-and-false").questions[4]), "right");
});

test("unset and blank values use the defaults", () => {
  const quiz = readQuiz("defaults");
  const [unset, blank] = quiz.questions;

  assert.equal(quiz.passPercentage, 70);
  assert.equal(quiz.maxAttempts, 2);
  assert.deepEqual([unset.text, unset.explanation, unset.correctAnswer], ["", "", ""]);
  assert.deepEqual([blank.text, blank.explanation, blank.correctAnswer], ["", "", "x"]);
});

test("exam/_index.md is built as a quiz", () => {
  const exam = JSON.parse(read("challenges/org/challenge/exam/index.json"));

  assert.equal(exam.type, "test");
  assert.deepEqual(exam.questions.map((question) => question.correctAnswer), ["_index.md"]);
  assert.match(read("challenges/org/challenge/exam/index.html"), /id="quiz-form"/);
});

test("lab/_index.md is built as a lab", () => {
  const lab = JSON.parse(read("challenges/org/challenge/lab/index.json"));
  const html = read("challenges/org/challenge/lab/index.html");

  assert.equal(lab.type, "lab");
  assert.equal(lab.starterCatalogLink, "https://cloud.layer5.io/catalog/starter");
  assert.match(html, /Start Your Lab/);
  assert.match(html, /Read this before you start\./);
});

test("omitted, empty, and incomplete embeds do not create lab cards", () => {
  for (const name of ["omitted", "empty", "partial"]) {
    const html = read("challenges/org/challenge", name, "index.html");
    assert.equal(html.includes('class="lab-action-card"'), false, name);
  }
});

test("embed-only labs show both designs without catalog buttons", () => {
  const html = read("challenges/org/challenge/embedded/index.html");
  for (const design of ["starter", "answer"]) {
    assert.ok(html.includes('id="' + design + '-design"'), design + " embed missing");
    assert.ok(html.includes('src="./' + design + '.js"'));
  }
  assert.ok(!html.includes("lab-action-btn"));
});

test("lab/_index.md still lists the pages in its folder", () => {
  const [, list] = read("challenges/org/challenge/lab/index.html").split('class="section-index"');

  assert.match(list, /href="[^"]*\/lab\/step\/"[^>]*>First step</);
});

const buildIsolatedQuiz = (frontMatter) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-guardrail-"));
  const contentDir = join(dir, "content");
  const courseDir = join(contentDir, "courses/org/course");
  const destDir = join(dir, "public");
  try {
    mkdirSync(courseDir, { recursive: true });
    writeFileSync(join(courseDir, "_index.md"), '---\ntitle: "Course"\ntype: "course"\n---\n');
    writeFileSync(join(courseDir, "quiz.md"), `---\n${JSON.stringify(frontMatter)}\n---\n`);
    execFileSync("hugo", ["-e", "dev", "--logLevel", "error", "--contentDir", contentDir, "--destination", destDir], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    });
    return {
      quiz: JSON.parse(readFileSync(join(destDir, "courses/org/course/quiz/index.json"), "utf8")),
      html: readFileSync(join(destDir, "courses/org/course/quiz/index.html"), "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("multi-set quiz with matching set marks, totalMarks/total_marks, and underscore types builds", () => {
  const { quiz, html } = buildIsolatedQuiz({
    title: "Valid Guardrails",
    type: "test",
    numberOfQuestions: 2,
    total_marks: 5,
    questions: [
      { id: "q1", text: "Q1", type: "single_answer", marks: 2, correctAnswer: "a", options: [{ id: "a", text: "A", isCorrect: true }] },
      { id: "q2", text: "Q2", type: "short_answer", marks: 3, correctAnswer: "ans" },
      { id: "q3", text: "Q3", type: "multiple_answers", marks: 4, options: [{ id: "a", text: "A", isCorrect: true }] },
      { id: "q4", text: "Q4", type: "short-answer", marks: 1, correctAnswer: "ans" },
    ],
  });

  assert.equal(quiz.totalMarks, 5);
  assert.equal(quiz.totalQuestionSets, 2);
  assert.deepEqual(quiz.questions.map((q) => q.type), ["single-answer", "short-answer", "multiple-answers", "short-answer"]);
  assert.match(html, /type="radio" name="selected_option_ids_q1"/);
  assert.match(html, /type="checkbox" name="selected_option_ids_q3"/);
  assert.match(html, /type="text" name="answer_text_q2"/);
});

test("mismatched marks across question sets fails the build", () => {
  assert.throws(
    () =>
      buildIsolatedQuiz({
        title: "Mismatched Sets",
        type: "test",
        numberOfQuestions: 2,
        questions: [
          { id: "q1", text: "Q1", type: "short-answer", marks: 2, correctAnswer: "a" },
          { id: "q2", text: "Q2", type: "short-answer", marks: 2, correctAnswer: "b" },
          { id: "q3", text: "Q3", type: "short-answer", marks: 2, correctAnswer: "c" },
          { id: "q4", text: "Q4", type: "short-answer", marks: 3, correctAnswer: "d" },
        ],
      }),
    (err) => /Question set 2 has total marks 5, which does not match set 1 total marks 4/.test(err.stderr || err.message)
  );
});

test("emitted integer-truncated marks must match across sets", () => {
  assert.throws(
    () =>
      buildIsolatedQuiz({
        title: "Fractional Truncated Mismatch",
        type: "test",
        numberOfQuestions: 2,
        questions: [
          { id: "q1", text: "Q1", type: "short-answer", marks: 0.5, correctAnswer: "a" },
          { id: "q2", text: "Q2", type: "short-answer", marks: 2.5, correctAnswer: "b" },
          { id: "q3", text: "Q3", type: "short-answer", marks: 1, correctAnswer: "c" },
          { id: "q4", text: "Q4", type: "short-answer", marks: 2, correctAnswer: "d" },
        ],
      }),
    (err) => /Question set 2 has total marks 3, which does not match set 1 total marks 2/.test(err.stderr || err.message)
  );
});

test("mismatched frontmatter totalMarks or total_marks fails the build", () => {
  for (const key of ["totalMarks", "total_marks"]) {
    assert.throws(
      () =>
        buildIsolatedQuiz({
          title: "Mismatched Total",
          type: "test",
          numberOfQuestions: 1,
          [key]: 0,
          questions: [{ id: "q1", text: "Q1", type: "short-answer", marks: 2, correctAnswer: "a" }],
        }),
      (err) => /Frontmatter totalMarks\/total_marks \(0\) does not match computed question set total marks \(2\)/.test(err.stderr || err.message)
    );
  }
});

test("unsupported question type fails the build", () => {
  for (const [badType, normalized] of [
    ["singe-answer", "singe-answer"],
    ["multiple-answer", "multiple-answer"],
    ["  singe_answer  ", "singe-answer"],
    [false, "false"],
    [0, "0"],
  ]) {
    assert.throws(
      () =>
        buildIsolatedQuiz({
          title: "Bad Type",
          type: "test",
          questions: [{ id: "q1", text: "Q1", type: badType, marks: 1, correctAnswer: "a" }],
        }),
      (err) =>
        new RegExp(
          `has unsupported type '${String(badType)}' \\(normalized: '${normalized}'\\)`
        ).test(err.stderr || err.message)
    );
  }
});

const buildIsolatedCourse = (files, jsonPaths = []) => {
  const dir = mkdtempSync(join(tmpdir(), "course-final-"));
  const contentDir = join(dir, "content");
  const courseDir = join(contentDir, "courses/org/course");
  const destDir = join(dir, "public");
  try {
    mkdirSync(courseDir, { recursive: true });
    writeFileSync(join(courseDir, "_index.md"), '---\ntitle: "Course"\ntype: "course"\n---\n');
    for (const [relPath, frontMatter] of Object.entries(files)) {
      const fullPath = join(courseDir, relPath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, `---\n${JSON.stringify(frontMatter)}\n---\n`);
    }
    execFileSync("hugo", ["-e", "dev", "--logLevel", "error", "--contentDir", contentDir, "--destination", destDir], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    });
    const outputs = {};
    for (const relJsonPath of jsonPaths) {
      outputs[relJsonPath] = JSON.parse(readFileSync(join(destDir, "courses/org/course", relJsonPath), "utf8"));
    }
    return outputs;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const minimalQuestion = [{ id: "q1", text: "Q1", type: "short-answer", marks: 1, correctAnswer: "a" }];

test("single optional non-test child in a course is not treated as a final test", () => {
  const outputs = buildIsolatedCourse(
    {
      "module-1/_index.md": {
        title: "Optional Module",
        type: "module",
        isOptional: true,
      },
    },
    ["../../index.json"]
  );

  const [mod] = outputs["../../index.json"].data[0].metadata.children;
  assert.equal(mod.type, "module");
  assert.deepEqual(mod.prerequisites, []);
});

test("final test is selected by File.Path order rather than title order", () => {
  const outputs = buildIsolatedCourse(
    {
      "01-intro-quiz.md": {
        title: "Zebra Quiz",
        type: "test",
        questions: minimalQuestion,
      },
      "02-final-exam.md": {
        title: "Alpha Exam",
        type: "test",
        questions: minimalQuestion,
      },
    },
    ["01-intro-quiz/index.json", "02-final-exam/index.json"]
  );

  const intro = outputs["01-intro-quiz/index.json"];
  const finalExam = outputs["02-final-exam/index.json"];

  assert.equal(intro.final, false);
  assert.deepEqual(intro.prerequisites, []);
  assert.equal(finalExam.final, true);
  assert.deepEqual(finalExam.prerequisites.map((p) => p.title), ["Zebra Quiz"]);
});

test("optional earlier test by File.Path does not fail build when its title sorts last", () => {
  const outputs = buildIsolatedCourse(
    {
      "01-intro-quiz.md": {
        title: "Zebra Quiz",
        type: "test",
        isOptional: true,
        questions: minimalQuestion,
      },
      "02-final-exam.md": {
        title: "Alpha Exam",
        type: "test",
        questions: minimalQuestion,
      },
    },
    ["01-intro-quiz/index.json", "02-final-exam/index.json"]
  );

  const intro = outputs["01-intro-quiz/index.json"];
  const finalExam = outputs["02-final-exam/index.json"];

  assert.equal(intro.final, false);
  assert.equal(finalExam.final, true);
  assert.deepEqual(finalExam.prerequisites, []);
});

test("explicit final flag overrides File.Path order and optional final test still fails", () => {
  const outputs = buildIsolatedCourse(
    {
      "01-intro-quiz.md": {
        title: "Intro Quiz",
        type: "test",
        final: true,
        questions: minimalQuestion,
      },
      "02-extra-quiz.md": {
        title: "Extra Quiz",
        type: "test",
        questions: minimalQuestion,
      },
    },
    ["01-intro-quiz/index.json", "02-extra-quiz/index.json"]
  );

  assert.equal(outputs["01-intro-quiz/index.json"].final, true);
  assert.deepEqual(outputs["01-intro-quiz/index.json"].prerequisites.map((p) => p.title), ["Extra Quiz"]);
  assert.equal(outputs["02-extra-quiz/index.json"].final, false);
  assert.deepEqual(outputs["02-extra-quiz/index.json"].prerequisites, []);

  assert.throws(
    () =>
      buildIsolatedCourse({
        "only-quiz.md": {
          title: "Only Quiz",
          type: "test",
          isOptional: true,
          questions: minimalQuestion,
        },
      }),
    (err) => /Final test cannot be optional/.test(err.stderr || err.message)
  );
});

test("more than one explicit final test in a section fails the build", () => {
  const quiz = (title, extra) => ({ title, type: "test", questions: minimalQuestion, ...extra });

  assert.throws(
    () =>
      buildIsolatedCourse({
        "01-first-exam.md": quiz("First Exam", { final: true }),
        "02-second-exam/_index.md": quiz("Second Exam", { final: true }),
        "03-quiz.md": quiz("Quiz"),
      }),
    (err) =>
      /Only one test per section can be marked as final, found 2: \S*01-first-exam\.md, \S*02-second-exam\/_index\.md/.test(
        err.stderr || err.message
      )
  );
});

test("one explicit final test in each section builds", () => {
  const quiz = (title, extra) => ({ title, type: "test", questions: minimalQuestion, ...extra });
  const outputs = buildIsolatedCourse(
    {
      "01-quiz.md": quiz("Course Quiz", { final: false }),
      "02-exam.md": quiz("Course Exam", { final: true }),
      "module-1/_index.md": { title: "Module", type: "module" },
      "module-1/01-quiz.md": quiz("Module Quiz"),
      "module-1/02-exam.md": quiz("Module Exam", { final: true }),
    },
    ["01-quiz/index.json", "02-exam/index.json", "module-1/01-quiz/index.json", "module-1/02-exam/index.json"]
  );

  for (const [dir, title] of [["", "Course Quiz"], ["module-1/", "Module Quiz"]]) {
    assert.equal(outputs[dir + "01-quiz/index.json"].final, false);
    assert.deepEqual(outputs[dir + "01-quiz/index.json"].prerequisites, []);
    assert.equal(outputs[dir + "02-exam/index.json"].final, true);
    assert.deepEqual(outputs[dir + "02-exam/index.json"].prerequisites.map((p) => p.title), [title]);
  }
});
