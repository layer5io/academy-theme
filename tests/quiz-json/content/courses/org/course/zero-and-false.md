---
title: "Unquoted 0 and false"
type: "test"
passPercentage: 0
maxAttempts: 0
numberOfQuestions: 1
questions:
  - id: "text"
    text: 0
    type: "single-answer"
    marks: 1
    explanation: 0
    options:
      - id: "a"
        text: false
        isCorrect: true
      - id: "b"
        text: 0
  - id: "answer-zero"
    text: "Zero value of an int?"
    type: "short-answer"
    marks: 1
    explanation: false
    correctAnswer: 0
  - id: "answer-false"
    text: "Zero value of a bool?"
    type: "short-answer"
    marks: 1
    correctAnswer: false
  - id: "option-id"
    text: "correctAnswer matches an option id"
    type: "single-answer"
    marks: 1
    correctAnswer: 0
    options:
      - id: 1
        text: "wrong"
      - id: 0
        text: "right"
  - id: "is-correct"
    text: "isCorrect wins over an unquoted correctAnswer"
    type: "single-answer"
    marks: 1
    correctAnswer: false
    options:
      - id: "a"
        text: "wrong"
      - id: "b"
        text: "right"
        isCorrect: true
---
