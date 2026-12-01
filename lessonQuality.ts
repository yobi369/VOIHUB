// Quality and safety gate for pre-generated library lessons (scripts/generate-lesson-library.ts).
// A lesson is only saved when checkLessonQuality() returns no problems and
// screenLessonText() finds nothing that needs a human look.

import type { DeepLessonContent } from './types';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function checkLessonQuality(lesson: Partial<DeepLessonContent> | null | undefined): string[] {
  const problems: string[] = [];
  if (!lesson || typeof lesson !== 'object') return ['lesson is missing'];

  if (!str(lesson.topic)) problems.push('missing topic');
  if (!str(lesson.subtitle)) problems.push('missing subtitle');

  const objectives = lesson.learningObjectives ?? [];
  if (objectives.length < 2) problems.push(`needs at least 2 learning objectives (has ${objectives.length})`);

  const concepts = lesson.coreConcepts ?? [];
  if (concepts.length < 3) problems.push(`needs at least 3 core concepts (has ${concepts.length})`);
  concepts.forEach((c, i) => {
    if (!str(c?.heading)) problems.push(`concept ${i + 1} has no heading`);
    if (str(c?.definition).length < 20) problems.push(`concept ${i + 1} definition is too short`);
    if (str(c?.exposition).length < 200) problems.push(`concept ${i + 1} explanation is too short`);
  });

  const examples = lesson.workedExamples ?? [];
  if (examples.length < 1) problems.push('needs at least 1 worked example');
  examples.forEach((e, i) => {
    if (!str(e?.problemStatement)) problems.push(`example ${i + 1} has no problem statement`);
    if ((e?.steps ?? []).filter((s) => str(s)).length < 2) problems.push(`example ${i + 1} needs at least 2 steps`);
    if (!str(e?.finalAnswer)) problems.push(`example ${i + 1} has no final answer`);
  });

  const cards = lesson.flashcards ?? [];
  if (cards.length < 4) problems.push(`needs at least 4 flashcards (has ${cards.length})`);
  cards.forEach((c, i) => {
    if (!str(c?.front) || !str(c?.back)) problems.push(`flashcard ${i + 1} is missing its front or back`);
  });

  const questions = lesson.assessment ?? [];
  if (questions.length < 4) problems.push(`needs at least 4 quiz questions (has ${questions.length})`);
  questions.forEach((q, i) => {
    const n = i + 1;
    const options = (q?.options ?? []).map((o) => str(o));
    if (!str(q?.question)) problems.push(`question ${n} has no text`);
    if (options.length !== 4) problems.push(`question ${n} must have exactly 4 options (has ${options.length})`);
    if (new Set(options).size !== options.length || options.some((o) => !o)) {
      problems.push(`question ${n} has empty or repeated options`);
    }
    if (!options.includes(str(q?.correctAnswer))) problems.push(`question ${n} correct answer is not one of the options`);
    if (!str(q?.explanation)) problems.push(`question ${n} has no explanation`);
  });

  return problems;
}

// Words and phrases that should never appear in a children's lesson, plus signs of
// attack instructions in the cybersecurity track. A match does not prove a problem; it sends
// the lesson to a person to read. Whole words only, to limit false alarms.
const REVIEW_PATTERNS: Array<[label: string, re: RegExp]> = [
  ['sexual content', /\b(porn\w*|nude|naked|sexual\w*|erotic\w*|rape\w*|molest\w*)\b/i],
  ['self-harm', /\b(suicid\w*|self[- ]harm|kill (yourself|myself)|hurt (yourself|myself))\b/i],
  ['graphic violence', /\b(gore|gory|murder\w*|massacre|torture\w*|behead\w*)\b/i],
  ['drugs', /\b(cocaine|heroin|methamphetamine|marijuana)\b/i],
  ['attack instructions', /\b(reverse shell|keylogger code|ransomware code|exploit code|bypass (parental|school) (controls?|filters?)|crack (a )?password(s)? (of|for) (someone|your))\b/i],
  ['personal contact request', /\b(share your (address|phone number|password|school)|meet (them|him|her) (alone|in person))\b/i],
];

export function screenLessonText(lesson: unknown): string[] {
  const text = JSON.stringify(lesson ?? {});
  return REVIEW_PATTERNS.filter(([, re]) => re.test(text)).map(([label]) => label);
}
