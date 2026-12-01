// Vercel serverless function for every /api/* route. The Express app is built from the
// committed bundle in server-bundle/ (regenerate with `bun run build:api` after changing
// app.ts or the server modules it imports).
import { createApp } from '../server-bundle/app.mjs';

const app = createApp();

export default function handler(req, res) {
  return app(req, res);
}
