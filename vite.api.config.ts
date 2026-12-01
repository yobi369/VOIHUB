import { defineConfig } from 'vite';

// Builds ONLY our server code (app.ts and its local imports) into one plain ES module that Node
// can run without TypeScript. Dependencies such as express and @google/genai stay external and
// come from node_modules. The output is committed (server-bundle/app.mjs) so deployments do not
// depend on build ordering; CI fails if it is out of date. Regenerate with: bun run build:api
export default defineConfig({
  publicDir: false,
  build: {
    ssr: 'serverless/entry.ts',
    outDir: 'server-bundle',
    emptyOutDir: true,
    target: 'node20',
    minify: false,
    sourcemap: false,
    rollupOptions: {
      output: { format: 'es', entryFileNames: 'app.mjs' },
    },
  },
});
