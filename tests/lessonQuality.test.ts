import assert from 'node:assert/strict';
import test from 'node:test';

import { checkLessonQuality, screenLessonText } from '../lessonQuality.ts';

const longText = 'A neuron adds up clues, each multiplied by how important that clue is, and then decides yes or no. '.repeat(3);

function goodLesson(): any {
  return {
    topic: 'Inputs and weights',
    subtitle: 'How a neuron decides',
    learningObjectives: ['Explain inputs', 'Calculate a weighted sum'],
    coreConcepts: [1, 2, 3].map((n) => ({
      heading: `Concept ${n}`,
      definition: 'A clear definition of the idea for children.',
      exposition: longText,
    })),
    workedExamples: [{ problemStatement: 'Fly a kite?', steps: ['Read wind', 'Add clues'], finalAnswer: 'Yes' }],
    flashcards: [1, 2, 3, 4].map((n) => ({ front: `Q${n}`, back: `A${n}` })),
    assessment: [1, 2, 3, 4].map((n) => ({
      question: `Question ${n}?`,
      options: ['A', 'B', 'C', 'D'],
      correctAnswer: 'B',
      explanation: 'Because B.',
    })),
  };
}

test('a complete lesson passes the quality gate', () => {
  assert.deepEqual(checkLessonQuality(goodLesson()), []);
});

test('missing or thin content is reported', () => {
  assert.ok(checkLessonQuality(null).length > 0);
  const thin = goodLesson();
  thin.coreConcepts = thin.coreConcepts.slice(0, 2);
  thin.coreConcepts[0].exposition = 'short';
  thin.flashcards = [];
  const problems = checkLessonQuality(thin).join(' | ');
  assert.match(problems, /at least 3 core concepts/);
  assert.match(problems, /concept 1 explanation is too short/);
  assert.match(problems, /at least 4 flashcards/);
});

test('quiz questions must have 4 distinct options and a correct answer among them', () => {
  const lesson = goodLesson();
  lesson.assessment[0].options = ['A', 'B', 'C'];
  lesson.assessment[1].options = ['A', 'A', 'C', 'D'];
  lesson.assessment[2].correctAnswer = 'Z';
  lesson.assessment[3].explanation = '';
  const problems = checkLessonQuality(lesson).join(' | ');
  assert.match(problems, /question 1 must have exactly 4 options/);
  assert.match(problems, /question 2 has empty or repeated options/);
  assert.match(problems, /question 3 correct answer is not one of the options/);
  assert.match(problems, /question 4 has no explanation/);
});

test('review screen flags unsuitable text but not normal cybersecurity teaching', () => {
  assert.deepEqual(screenLessonText(goodLesson()), []);
  assert.deepEqual(
    screenLessonText({ t: 'A firewall blocks an attack, and a strong password keeps your account safe. Never share it.' }),
    []
  );
  assert.deepEqual(screenLessonText({ t: 'Here is some graphic gore.' }), ['graphic violence']);
  assert.ok(screenLessonText({ t: 'Here is a reverse shell you can run.' }).includes('attack instructions'));
  assert.ok(screenLessonText({ t: 'Please share your phone number with me.' }).includes('personal contact request'));
});
