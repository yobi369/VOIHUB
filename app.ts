import express from 'express';
import { parseBearerToken, verifyFirebaseIdToken } from './serverAuth.ts';
import { LessonGenerationError, generateLessonContent } from './lessonGenerator.ts';
import {
  BLOCKED_REPLY,
  CHILD_SAFETY_RULES,
  SAFEGUARDING_REPLY,
  SAFETY_SETTINGS,
  detectSafeguardingConcern,
  redactPersonalInfo,
} from './childSafety.ts';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createSharedDailyCap, createSharedRateLimiter, remoteStoreFromEnv } from './serverRateStore.ts';
import {
  DEPTH_LEVELS,
  DIFFICULTIES,
  MAX_TEXT,
  MODES,
  cleanText,
  parseGrade,
  pickOne,
  positiveIntFromEnv,
} from './serverGuards.ts';

// Override with GEMINI_MODEL without a code change if the default is unavailable.
const MODEL_TEXT = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';

// Abuse protection for the public AI endpoints (tunable via env). When a Redis REST store is
// configured (UPSTASH_REDIS_REST_* or KV_REST_API_*), counters are shared across serverless
// instances; otherwise each instance limits on its own.
const rateStore = remoteStoreFromEnv();
const RATE_WINDOW_MS = positiveIntFromEnv(process.env.AI_RATE_WINDOW_MS, 10 * 60 * 1000);
const RATE_MAX = positiveIntFromEnv(process.env.AI_RATE_MAX, 30);
// A whole class or school often shares one public IP, so the per-IP limit is much higher than the
// per-account limit. It is only a backstop; the per-account limit is what keeps one child's use fair.
const IP_RATE_MAX = positiveIntFromEnv(process.env.AI_IP_RATE_MAX, 300);
const aiRateLimiter = createSharedRateLimiter({ prefix: 'ip', windowMs: RATE_WINDOW_MS, max: IP_RATE_MAX, store: rateStore });
// Enforce a separate quota per authenticated account as well as per source IP.
const aiUserRateLimiter = createSharedRateLimiter({ prefix: 'user', windowMs: RATE_WINDOW_MS, max: RATE_MAX, store: rateStore });
const aiDailyCap = createSharedDailyCap({ limit: positiveIntFromEnv(process.env.AI_DAILY_CAP, 5000), store: rateStore });

const AI_UNAVAILABLE = 'The AI tutor is temporarily unavailable. Please try again in a moment.';

function sendApiError(res: express.Response, route: string, error: any, fallbackMessage: string) {
  console.error(`Error in ${route}:`, error);
  const upstream = Number(error?.statusCode || error?.status);
  if (upstream === 429) {
    return res.status(429).json({ error: 'The AI tutor is busy right now. Please try again shortly.' });
  }
  if (upstream === 503) {
    return res.status(503).json({ error: AI_UNAVAILABLE });
  }
  // Never expose raw upstream/internal error text to clients.
  return res.status(500).json({ error: fallbackMessage });
}

const firebaseAuthGuard: express.RequestHandler = async (req, res, next) => {
  const webApiKey = process.env.FIREBASE_WEB_API_KEY;
  if (!webApiKey) {
    return res.status(503).json({ error: 'AI authentication is not configured.' });
  }

  const idToken = parseBearerToken(req.get('authorization'));
  if (!idToken) {
    return res.status(401).json({ error: 'Sign in to use AI-powered learning features.' });
  }

  try {
    const identity = await verifyFirebaseIdToken(idToken, webApiKey);
    if (!identity) {
      return res.status(401).json({ error: 'Your session is invalid or has expired. Please sign in again.' });
    }
    if (!identity.emailVerified) {
      return res.status(403).json({ error: 'Verify your email address before using AI-powered learning features.' });
    }
    res.locals.firebaseUser = identity;
    next();
  } catch {
    // Do not expose provider responses, tokens, or API-key details to clients.
    console.error('Firebase ID token verification is temporarily unavailable.');
    return res.status(503).json({ error: 'Authentication service temporarily unavailable.' });
  }
};

const aiGuard: express.RequestHandler = async (req, res, next) => {
  const userId = res.locals.firebaseUser?.uid;
  if (typeof userId !== 'string' || !userId) {
    return res.status(401).json({ error: 'Sign in to use AI-powered learning features.' });
  }

  try {
    const [userLimit, ipLimit] = await Promise.all([
      aiUserRateLimiter.check(userId),
      aiRateLimiter.check(req.ip || 'unknown'),
    ]);
    const limit = !userLimit.allowed ? userLimit : ipLimit;

    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      return res.status(429).json({ error: 'Too many requests. Please wait a bit before trying again.' });
    }
    if (!(await aiDailyCap.tryConsume())) {
      return res.status(503).json({ error: 'The daily AI limit has been reached. Please come back tomorrow.' });
    }
    next();
  } catch (err) {
    next(err);
  }
};

/**
 * JSON body parser that also works on hosts which have already read and parsed the request
 * body (Vercel Node functions do), where express.json() alone would fail on the used-up stream.
 */
const parseJsonBody = express.json({ limit: '100kb' });
const jsonBody: express.RequestHandler = (req, res, next) => {
  let preParsed: unknown;
  try {
    preParsed = (req as any).body;
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body.' });
  }
  if (preParsed && typeof preParsed === 'object' && Object.keys(preParsed as object).length > 0) {
    return next();
  }
  return parseJsonBody(req, res, next);
};

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw Object.assign(new Error('GEMINI_API_KEY is not configured.'), { statusCode: 503 });
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const practiceSchema = {
  type: Type.OBJECT,
  properties: {
    problems: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          problemStatement: { type: Type.STRING },
          steps: { type: Type.ARRAY, items: { type: Type.STRING } },
          finalAnswer: { type: Type.STRING },
        },
        required: ['title', 'difficulty', 'problemStatement', 'steps', 'finalAnswer'],
      },
    },
  },
  required: ['problems'],
};

/** Builds the API (no static files, no listener) so it can run on Node or as a serverless function. */
export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  // Hosts such as Vercel / Cloud Run / Render / Fly sit behind one proxy; needed for a correct client IP.
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(jsonBody);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
      model: MODEL_TEXT,
    });
  });

  // AI endpoints require a valid, email-verified Firebase user before rate limiting or provider access.
  app.use('/api/lesson', firebaseAuthGuard, aiGuard);
  app.use('/api/practice', firebaseAuthGuard, aiGuard);
  app.use('/api/tutor', firebaseAuthGuard, aiGuard);

  app.post('/api/lesson/generate', async (req, res) => {
    try {
      const body = req.body ?? {};
      const grade = parseGrade(body.grade);
      const subjectName = cleanText(body.subjectName, MAX_TEXT.subjectName);
      const unitTitle = cleanText(body.unitTitle, MAX_TEXT.unitTitle);
      const topic = cleanText(body.topic, MAX_TEXT.topic);
      const moduleId = cleanText(body.moduleId, MAX_TEXT.moduleId);
      const depthLevel = pickOne(body.depthLevel, DEPTH_LEVELS, 'standard');
      if (!topic || !subjectName || grade === null) {
        return res.status(400).json({ error: 'Missing or invalid fields: grade (1-9), subjectName, topic.' });
      }

      const ai = getAiClient();
      const result = await generateLessonContent(
        ai,
        { moduleId, grade, subjectName, unitTitle, topic, depthLevel },
        MODEL_TEXT
      );
      res.json(result);
    } catch (error: any) {
      if (error instanceof LessonGenerationError) {
        return res.status(error.status).json({ error: error.message });
      }
      sendApiError(res, '/api/lesson/generate', error, 'Failed to synthesize deep curriculum monograph.');
    }
  });

  app.post('/api/practice/generate', async (req, res) => {
    try {
      const body = req.body ?? {};
      const grade = parseGrade(body.grade);
      const subjectName = cleanText(body.subjectName, MAX_TEXT.subjectName);
      const topic = cleanText(body.topic, MAX_TEXT.topic);
      const difficulty = pickOne(body.difficulty, DIFFICULTIES, 'Intermediate');
      if (grade === null || !subjectName || !topic) {
        return res.status(400).json({ error: 'Missing or invalid fields: grade (1-9), subjectName, topic.' });
      }
      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_TEXT,
        contents: `Generate 3 original, engaging ${difficulty}-level practice problems for Class ${grade} ${subjectName} on "${topic}". Each problem must be clear for a Class ${grade} student while preserving real AI, networking, or defensive cybersecurity accuracy, with step-by-step derivations and a verified final answer.`,
        config: {
          systemInstruction: `You are a master educator writing hands-on AI, Networking, and ethical defensive Cybersecurity challenges for young learners in Classes 1–9.\n\n${CHILD_SAFETY_RULES}`,
          safetySettings: SAFETY_SETTINGS,
          responseMimeType: 'application/json',
          responseSchema: practiceSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const rawPractice = (response.text ?? '{}').trim();
      let parsed: any;
      try {
        parsed = JSON.parse(rawPractice);
      } catch {
        return res.status(502).json({ error: 'Model returned malformed JSON for practice drills.' });
      }
      const problems = Array.isArray(parsed?.problems)
        ? parsed.problems.map((p: any, idx: number) => ({
            title: typeof p?.title === 'string' ? p.title : `Problem ${idx + 1}`,
            difficulty: typeof p?.difficulty === 'string' ? p.difficulty : String(difficulty),
            problemStatement: typeof p?.problemStatement === 'string' ? p.problemStatement : '',
            steps: Array.isArray(p?.steps) ? p.steps.filter((s: unknown): s is string => typeof s === 'string') : [],
            finalAnswer: typeof p?.finalAnswer === 'string' ? p.finalAnswer : '',
          }))
        : [];
      res.json({ problems });
    } catch (error: any) {
      sendApiError(res, '/api/practice/generate', error, 'Failed to generate practice drill.');
    }
  });

  app.post('/api/tutor/chat', async (req, res) => {
    try {
      const body = req.body ?? {};
      const grade = parseGrade(body.grade);
      const subjectName = cleanText(body.subjectName, MAX_TEXT.subjectName);
      const topic = cleanText(body.topic, MAX_TEXT.topic);
      const mode = pickOne(body.mode, MODES, 'socratic');
      const rawMessage = cleanText(body.message, MAX_TEXT.message);
      const history = body.history;
      if (!rawMessage || !topic || !subjectName || grade === null) {
        return res.status(400).json({ error: 'Missing or invalid fields: grade (1-9), subjectName, topic, message.' });
      }

      // A child who may be at risk gets a fixed, human-reviewed reply. The model is not involved.
      if (detectSafeguardingConcern(rawMessage)) {
        console.warn('Safeguarding message handled with fixed reply (content not logged).');
        return res.json({ reply: SAFEGUARDING_REPLY, safeguarding: true });
      }
      // Personal details are removed before anything leaves our server.
      const message = redactPersonalInfo(rawMessage);

      const ai = getAiClient();
      const modeGuides: Record<string, string> = {
        socratic:
          'Use the Socratic method: guide the student toward discovering the principle themselves with targeted probing questions, clear intuition checks, and concise step hints.',
        worked_problem:
          'Walk through a concrete step-by-step derivation or case study related to the student question, explaining why each transformation is valid.',
        feynman_test:
          'Act as an attentive peer asking the student to explain the concept in plain language, gently spotting any logical gaps or hidden assumptions.',
        deep_extension:
          'Connect this Grade ' + grade + ' topic to advanced university-level research, formal proofs, or real-world engineering systems.',
      };

      const systemInstruction = `You are VOI HUB Mentor, an encouraging, crystal-clear specialist in Artificial Intelligence, Computer Networking, and defensive Cybersecurity teaching a Class ${grade} child (ages ${grade + 5}–${grade + 6}) studying "${topic}" in ${subjectName}. ${modeGuides[mode] || modeGuides.socratic} Always keep cybersecurity guidance strictly ethical and defensive. Keep formatting clean, legible, and well-structured without raw markdown noise.\n\n${CHILD_SAFETY_RULES}`;

      const chatHistory = Array.isArray(history)
        ? history
            .filter((h: any) => h && (h.role === 'user' || h.role === 'model') && typeof h.content === 'string')
            .slice(-10)
            .map((h: any) => ({
              role: h.role,
              parts: [{ text: redactPersonalInfo(cleanText(h.content, MAX_TEXT.historyItem)) }],
            }))
            .filter((h) => h.parts[0].text.length > 0)
        : [];

      const chat = ai.chats.create({
        model: MODEL_TEXT,
        history: chatHistory,
        config: {
          systemInstruction,
          safetySettings: SAFETY_SETTINGS,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const reply = await chat.sendMessage({ message });
      // A filtered or empty response must never reach a child as a blank bubble.
      const replyText = (reply.text ?? '').trim();
      res.json({ reply: replyText || BLOCKED_REPLY });
    } catch (error: any) {
      sendApiError(res, '/api/tutor/chat', error, 'Tutor communication failed.');
    }
  });

  // Unknown /api routes must return JSON, not the SPA shell.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  // Malformed JSON / oversized bodies: respond with JSON instead of an HTML stack trace.
  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(err);
    const status = err?.status === 413 ? 413 : err?.type === 'entity.parse.failed' ? 400 : 500;
    if (status === 500) console.error('Unhandled server error:', err);
    res.status(status).json({
      error: status === 413 ? 'Request too large.' : status === 400 ? 'Invalid JSON body.' : 'Internal server error.',
    });
  });

  return app;
}
