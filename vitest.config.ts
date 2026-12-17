import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Tests resolve `@webmcp-loom/runtime` to its source rather than its build
 * output. `npm run verify` runs tests before the build, so resolving through
 * the package's `exports` field would fail on a clean checkout, and it would
 * also make the test result depend on whether a stale `dist/` happened to be
 * lying around.
 */
export default defineConfig({
  test: {
    // OpenUI packages send anonymous telemetry from Node unless told not to.
    env: { OPENUI_TELEMETRY_DISABLED: '1' },
  },
  resolve: {
    alias: {
      '@webmcp-loom/model-adapters/retrieval': fileURLToPath(
        new URL('./packages/model-adapters/src/retrieval.ts', import.meta.url),
      ),
      '@webmcp-loom/model-adapters': fileURLToPath(
        new URL('./packages/model-adapters/src/index.ts', import.meta.url),
      ),
      '@webmcp-loom/runtime': fileURLToPath(
        new URL('./packages/runtime/src/index.ts', import.meta.url),
      ),
    },
  },
});
