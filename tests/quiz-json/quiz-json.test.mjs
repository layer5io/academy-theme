// Builds the quizzes and labs in ./content with this theme and checks the generated index.json and index.html files.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

test("lab/_index.md still lists the pages in its folder", () => {
  const [, list] = read("challenges/org/challenge/lab/index.html").split('class="section-index"');

  assert.match(list, /href="[^"]*\/lab\/step\/"[^>]*>First step</);
});
