// Pre-generates the lesson library: one reviewed JSON file per curriculum module in public/lessons/.
// Children then read lessons straight from static files: no AI call, no sign-in, works on slow links.
//
//   GEMINI_API_KEY=... npx tsx scripts/generate-lesson-library.ts [options]
//
// Options: --grade 1 --subject "Cybersecurity & Defense" --limit 20 --concurrency 2
//          --model <id> --out public/lessons --dry-run
// The script is resumable: files that already exist are skipped. Lessons that fail the quality or
// safety gate are written to <out>/_review/ (not served) so a person can read them.

import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { GoogleGenAI } from '@google/genai';

import { ALL_MODULES } from '../data/curriculum.ts';
import { getBuiltInMonograph } from '../data/foundationalLessons.ts';
import { checkLessonQuality, screenLessonText } from '../lessonQuality.ts';

const { values } = parseArgs({
  options: {
    grade: { type: 'string' },
    subject: { type: 'string' },
    limit: { type: 'string' },
    concurrency: { type: 'string', default: '2' },
    model: { type: 'string' },
    out: { type: 'string', default: 'public/lessons' },
    'dry-run': { type: 'boolean', default: false },
  },
});

const outDir = path.resolve(values.out!);
const reviewDir = path.join(outDir, '_review');
const model = values.model || process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
const concurrency = Math.max(1, Math.min(6, Number(values.concurrency) || 2));
const limit = values.limit ? Math.max(1, Number(values.limit)) : Infinity;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let modules = ALL_MODULES.filter((m) => {
  if (values.grade && m.grade !== Number(values.grade)) return false;
  if (values.subject && m.subjectName.toLowerCase() !== values.subject.toLowerCase()) return false;
  return true;
});

async function existingIds(): Promise<Set<string>> {
  try {
    const files = await readdir(outDir);
    return new Set(files.filter((f) => f.endsWith('.json') && f !== 'manifest.json').map((f) => f.slice(0, -5)));
  } catch {
    return new Set();
  }
}

async function writeManifest() {
  const ids = [...(await existingIds())].sort();
  await writeFile(
    path.join(outDir, 'manifest.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), count: ids.length, ids }, null, 1)
  );
  return ids.length;
}

// Loaded only when generating, so --dry-run needs no API client.
let generateLessonContent: typeof import('../lessonGenerator.ts').generateLessonContent;

async function generateOne(ai: GoogleGenAI, m: (typeof ALL_MODULES)[number]) {
  let lastError = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const lesson: any = await generateLessonContent(
        ai,
        {
          moduleId: m.id,
          grade: m.grade,
          subjectName: m.subjectName,
          unitTitle: m.unitTitle,
          topic: m.title,
          depthLevel: 'standard',
        },
        model
      );
      lesson.source = 'ai-monograph';
      const problems = checkLessonQuality(lesson);
      const flags = screenLessonText(lesson);
      if (problems.length === 0 && flags.length === 0) {
        await writeFile(path.join(outDir, `${m.id}.json`), JSON.stringify(lesson));
        return { ok: true as const };
      }
      lastError = [...problems, ...flags.map((f) => `flagged: ${f}`)].join('; ');
      if (flags.length > 0 && problems.length === 0) {
        // Needs a person; do not retry blindly.
        await mkdir(reviewDir, { recursive: true });
        await writeFile(path.join(reviewDir, `${m.id}.json`), JSON.stringify({ lesson, flags }, null, 1));
        return { ok: false as const, error: lastError };
      }
    } catch (err: any) {
      lastError = String(err?.message || err).slice(0, 200);
      const rateLimited = /429|quota|rate/i.test(lastError);
      await sleep((rateLimited ? 30000 : 3000) * attempt);
    }
  }
  return { ok: false as const, error: lastError };
}

async function main() {
  const done = await existingIds();
  const todo = modules.filter((m) => !done.has(m.id) && !getBuiltInMonograph(m.id));
  const builtIn = modules.filter((m) => getBuiltInMonograph(m.id)).length;
  const subset = todo.slice(0, limit);

  console.log(`Modules selected: ${modules.length}`);
  console.log(`  already in library: ${modules.length - todo.length - builtIn}`);
  console.log(`  covered by built-in lessons: ${builtIn}`);
  console.log(`  to generate: ${todo.length}${subset.length < todo.length ? ` (this run: ${subset.length})` : ''}`);
  if (values['dry-run']) return;

  if (!process.env.GEMINI_API_KEY) {
    console.error('GEMINI_API_KEY is not set.');
    process.exit(1);
  }
  const { GoogleGenAI } = await import('@google/genai');
  ({ generateLessonContent } = await import('../lessonGenerator.ts'));
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  await mkdir(outDir, { recursive: true });

  let next = 0;
  let ok = 0;
  const failed: string[] = [];
  async function worker() {
    while (next < subset.length) {
      const m = subset[next++];
      const res = await generateOne(ai, m);
      if (res.ok) ok++;
      else failed.push(`${m.id}: ${res.error}`);
      console.log(`[${ok + failed.length}/${subset.length}] ${res.ok ? 'ok  ' : 'FAIL'} ${m.id}${res.ok ? '' : ` — ${res.error}`}`);
      if (res.ok && ok % 10 === 0) await writeManifest();
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  const total = await writeManifest();
  console.log(`\nDone. Generated ${ok}, failed ${failed.length}. Library now has ${total} lessons.`);
  if (failed.length) console.log('Re-run the same command to retry failures.\n' + failed.join('\n'));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
