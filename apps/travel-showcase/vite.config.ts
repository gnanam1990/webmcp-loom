import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { createAskMiddleware } from './server/ask-proxy.js';
import type { AskProxyOptions } from './server/ask-proxy.js';
import type { Plugin } from 'vite';

// OpenUI packages send anonymous telemetry from Node unless told not to.
process.env.OPENUI_TELEMETRY_DISABLED ??= '1';

/**
 * Mounts the OpenUI key proxy (`POST /api/ask`) on the dev and preview
 * servers. The key stays in this Node process; the browser never sees it.
 * Without `THESYS_API_KEY` and `MODEL_NAME` the route answers 503 and the
 * panel shows its code-built replay layout. A static host has no route at all,
 * which the panel also treats as replay.
 */
function askProxy(mode: string): Plugin {
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), '');
  const options: AskProxyOptions = {
    ...(env.THESYS_API_KEY ? { apiKey: env.THESYS_API_KEY } : {}),
    ...(env.MODEL_NAME ? { model: env.MODEL_NAME } : {}),
    ...(env.MODEL_BASE_URL ? { baseUrl: env.MODEL_BASE_URL } : {}),
  };
  const middleware = createAskMiddleware(options);
  return {
    name: 'webmcp-loom-ask-proxy',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

interface WorkspaceSourceConfig {
  readonly compilerOptions?: {
    readonly paths?: Record<string, readonly string[]>;
  };
}

const workspaceSourceConfig = JSON.parse(readFileSync(
  new URL('./tsconfig.runtime-source.json', import.meta.url),
  'utf8',
)) as WorkspaceSourceConfig;
const workspaceSourceAliases = Object.fromEntries(
  Object.entries(workspaceSourceConfig.compilerOptions?.paths ?? {}).map(([packageName, targets]) => {
    if (targets.length !== 1 || targets[0] === undefined) {
      throw new Error(`Expected ${packageName} source alias to have exactly one target.`);
    }
    return [packageName, fileURLToPath(new URL(targets[0], import.meta.url))];
  }),
);
if (Object.keys(workspaceSourceAliases).length === 0) {
  throw new Error('Expected at least one workspace source alias.');
}

/**
 * The showcase bundles workspace packages from source for the same reason the
 * tests resolve the runtime that way: the root build runs workspaces in
 * parallel, so depending on a sibling package's `dist/` makes build order
 * load-bearing and can silently bundle stale output.
 *
 * `base` is relative so the built page can be opened from any path, including
 * a plain static file server during the pre-pull-request visual check.
 */
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), askProxy(mode)],
  resolve: {
    alias: workspaceSourceAliases,
  },
  build: {
    outDir: 'dist-web',
    emptyOutDir: true,
    target: 'es2022',
  },
}));
