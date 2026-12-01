import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { CHILD_SAFETY_RULES, SAFETY_SETTINGS } from './childSafety.ts';

// Lesson generation shared by the API route (app.ts) and the offline library script
// (scripts/generate-lesson-library.ts), so both use the same prompts, schema and safety rules.

/** An error with the HTTP status the API route should answer with. */
export class LessonGenerationError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'LessonGenerationError';
    this.status = status;
  }
}

export interface LessonRequest {
  moduleId: string;
  grade: number;
  subjectName: string;
  unitTitle: string;
  topic: string;
  depthLevel: 'standard' | 'olympiad';
}

const deepLessonSchema = {
  type: Type.OBJECT,
  properties: {
    subtitle: { type: Type.STRING, description: 'Concise academic subtitle summarizing the scope of the treatise.' },
    estimatedStudyMinutes: { type: Type.INTEGER, description: 'Realistic study time in minutes (20 to 60).' },
    prerequisites: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3 to 4 foundational concepts a student should know beforehand.',
    },
    learningObjectives: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '4 measurable academic mastery objectives.',
    },
    coreConcepts: {
      type: Type.ARRAY,
      description: '4 to 5 deep, rigorously structured conceptual sections building from intuition to formal theory.',
      items: {
        type: Type.OBJECT,
        properties: {
          heading: { type: Type.STRING },
          definition: { type: Type.STRING, description: 'Formal textbook definition in 1-2 crisp sentences.' },
          exposition: { type: Type.STRING, description: 'Multi-paragraph deep academic explanation with clear logical progression.' },
          formula: { type: Type.STRING, description: 'Key mathematical formula, chemical equation, or formal rule if applicable.' },
          historicalContext: { type: Type.STRING, description: 'Who discovered or formalized this idea and why it mattered.' },
          realWorldApplication: { type: Type.STRING, description: 'Concrete modern engineering, scientific, or civic application.' },
        },
        required: ['heading', 'definition', 'exposition', 'historicalContext', 'realWorldApplication'],
      },
    },
    workedExamples: {
      type: Type.ARRAY,
      description: '3 multi-step worked problems or case studies demonstrating exact method.',
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          problemStatement: { type: Type.STRING },
          givenData: { type: Type.ARRAY, items: { type: Type.STRING } },
          steps: { type: Type.ARRAY, items: { type: Type.STRING } },
          finalAnswer: { type: Type.STRING },
          keyInsight: { type: Type.STRING },
        },
        required: ['title', 'problemStatement', 'givenData', 'steps', 'finalAnswer', 'keyInsight'],
      },
    },
    commonMisconceptions: {
      type: Type.ARRAY,
      description: '3 frequent student errors and exact conceptual corrections.',
      items: {
        type: Type.OBJECT,
        properties: {
          myth: { type: Type.STRING },
          reality: { type: Type.STRING },
          diagnosticTip: { type: Type.STRING },
        },
        required: ['myth', 'reality', 'diagnosticTip'],
      },
    },
    flashcards: {
      type: Type.ARRAY,
      description: '6 active-recall flashcards covering definitions, theorems, and edge cases.',
      items: {
        type: Type.OBJECT,
        properties: {
          front: { type: Type.STRING },
          back: { type: Type.STRING },
          formula: { type: Type.STRING },
          hint: { type: Type.STRING },
        },
        required: ['front', 'back', 'hint'],
      },
    },
    assessment: {
      type: Type.ARRAY,
      description: '5 graded multiple-choice assessment items covering Conceptual, Computational, Applied, Error Analysis, and Synthesis tiers.',
      items: {
        type: Type.OBJECT,
        properties: {
          tier: { type: Type.STRING },
          question: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          correctAnswer: { type: Type.STRING },
          explanation: { type: Type.STRING },
        },
        required: ['tier', 'question', 'options', 'correctAnswer', 'explanation'],
      },
    },
    furtherInquiry: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3 advanced extension research questions.',
    },
  },
  required: [
    'subtitle',
    'estimatedStudyMinutes',
    'prerequisites',
    'learningObjectives',
    'coreConcepts',
    'workedExamples',
    'commonMisconceptions',
    'flashcards',
    'assessment',
    'furtherInquiry',
  ],
};

export async function generateLessonContent(ai: GoogleGenAI, req: LessonRequest, model: string) {
  const { moduleId, grade, subjectName, unitTitle, topic, depthLevel } = req;
  const depthInstruction =
    depthLevel === 'olympiad'
      ? `Push into honors/architect rigor appropriate for an advanced Class ${grade} student: include formal protocols, mathematical derivations, edge cases, defensive architecture trade-offs, and challenging analytical problems.`
      : `Write an engaging, deeply educational textbook-grade lesson tailored carefully to a Class ${grade} child (roughly ages ${grade + 5}–${grade + 6}) learning technology: blend crystal-clear everyday analogies (like post offices, Lego blocks, walkie-talkies, or locked diaries) with real, accurate Artificial Intelligence, Networking, or Cybersecurity terminology—never dumbed down or vague.`;

  const safetyNote =
    'All Cybersecurity material must teach strictly defensive, ethical, white-hat safety, cryptography, and protection principles—never provide actionable malware payloads or illegal intrusion instructions.';

  const systemInstruction = `You are a distinguished children's computer science, AI, networking, and cybersecurity educator authoring monographs for VOI HUB (Classes 1–9). ${depthInstruction} ${safetyNote} Ensure every assessment item has exactly 4 distinct options and that correctAnswer matches one of the options verbatim. Do not use markdown headers inside prose paragraphs; write clean, structured prose.\n\n${CHILD_SAFETY_RULES}`;

  const prompt = `Create a comprehensive, deeply researched VOI HUB study monograph for children:
- Class: ${grade} (Ages ${grade + 5}–${grade + 6})
- Tech Track: ${subjectName}
- Unit: ${unitTitle || 'Core Curriculum'}
- Topic: ${topic}
- Depth Mode: ${depthLevel}

Provide 4 to 5 thorough core conceptual sections (each with formal definition, multi-paragraph kid-friendly yet technically exact exposition, formula/protocol specification where applicable, historical origin, and real-world engineering application), 3 multi-step worked examples, 3 common misconceptions, 6 high-yield flashcards, 5 multi-tier mastery assessment questions (Conceptual, Computational, Applied, Error Analysis, Synthesis), and 3 further inquiry prompts.`;

  const response = await ai.models.generateContent({
    model: model,
    contents: prompt,
    config: {
      systemInstruction,
      safetySettings: SAFETY_SETTINGS,
      responseMimeType: 'application/json',
      responseSchema: deepLessonSchema,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new LessonGenerationError(502, 'Model returned an empty monograph response.');
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new LessonGenerationError(502, 'Model returned malformed JSON for monograph response.');
  }

  const toStrList = (val: unknown): string[] =>
    Array.isArray(val) ? val.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : [];

  const validTiers = ['Conceptual', 'Computational', 'Applied', 'Error Analysis', 'Synthesis'];

  const result = {
    moduleId: moduleId || `${grade}-${subjectName}-${topic}`,
    topic,
    subtitle: typeof parsed?.subtitle === 'string' ? parsed.subtitle : `${subjectName} — Grade ${grade}`,
    grade: Number(grade),
    subjectName,
    estimatedStudyMinutes: Number(parsed?.estimatedStudyMinutes) || 30,
    prerequisites: toStrList(parsed?.prerequisites),
    learningObjectives: toStrList(parsed?.learningObjectives),
    coreConcepts: Array.isArray(parsed?.coreConcepts)
      ? parsed.coreConcepts.map((s: any, idx: number) => ({
          heading: typeof s?.heading === 'string' ? s.heading : `Section ${idx + 1}`,
          definition: typeof s?.definition === 'string' ? s.definition : '',
          exposition: typeof s?.exposition === 'string' ? s.exposition : '',
          formula: typeof s?.formula === 'string' && s.formula ? s.formula : undefined,
          historicalContext: typeof s?.historicalContext === 'string' ? s.historicalContext : '',
          realWorldApplication: typeof s?.realWorldApplication === 'string' ? s.realWorldApplication : '',
        }))
      : [],
    workedExamples: Array.isArray(parsed?.workedExamples)
      ? parsed.workedExamples.map((e: any, idx: number) => ({
          title: typeof e?.title === 'string' ? e.title : `Example ${idx + 1}`,
          problemStatement: typeof e?.problemStatement === 'string' ? e.problemStatement : '',
          givenData: toStrList(e?.givenData),
          steps: toStrList(e?.steps),
          finalAnswer: typeof e?.finalAnswer === 'string' ? e.finalAnswer : '',
          keyInsight: typeof e?.keyInsight === 'string' ? e.keyInsight : '',
        }))
      : [],
    commonMisconceptions: Array.isArray(parsed?.commonMisconceptions)
      ? parsed.commonMisconceptions.map((m: any) => ({
          myth: typeof m?.myth === 'string' ? m.myth : '',
          reality: typeof m?.reality === 'string' ? m.reality : '',
          diagnosticTip: typeof m?.diagnosticTip === 'string' ? m.diagnosticTip : '',
        }))
      : [],
    flashcards: Array.isArray(parsed?.flashcards)
      ? parsed.flashcards.map((c: any, idx: number) => ({
          id: `${moduleId || topic}-fc-${idx + 1}`,
          front: typeof c?.front === 'string' ? c.front : '',
          back: typeof c?.back === 'string' ? c.back : '',
          formula: typeof c?.formula === 'string' && c.formula ? c.formula : undefined,
          hint: typeof c?.hint === 'string' ? c.hint : '',
        }))
      : [],
    assessment: Array.isArray(parsed?.assessment)
      ? parsed.assessment.map((q: any, idx: number) => {
          const normalizedTier = validTiers.includes(q?.tier) ? q.tier : validTiers[idx % validTiers.length];
          const options = toStrList(q?.options);
          const safeOptions = options.length > 0 ? options : ['Option A', 'Option B', 'Option C', 'Option D'];
          return {
            id: `${moduleId || topic}-q-${idx + 1}`,
            tier: normalizedTier,
            question: typeof q?.question === 'string' ? q.question : '',
            options: safeOptions,
            correctAnswer: typeof q?.correctAnswer === 'string' && q.correctAnswer ? q.correctAnswer : safeOptions[0],
            explanation: typeof q?.explanation === 'string' ? q.explanation : '',
          };
        })
      : [],
    furtherInquiry: toStrList(parsed?.furtherInquiry),
    source: 'ai-monograph' as const,
    generatedAt: new Date().toISOString(),
    depthLevel: depthLevel === 'olympiad' ? ('olympiad' as const) : ('standard' as const),
  };
  return result;
}
