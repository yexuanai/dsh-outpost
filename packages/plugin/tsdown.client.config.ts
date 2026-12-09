import { defineConfig } from 'tsdown'

/**
 * Builds the browser half in the client module system's format: one script that
 * registers `{ id, factory }` through `window.__ModuleLoader__.load`, where the
 * factory receives the page's module loader as `require` and returns the
 * module's exports (see `packages/client/modules` in the dsh repository).
 * Every dependency stays external: the page's shared module table answers React
 * and the `@deepseek-ai/dsh-client-*` packages, and the factory must close over
 * nothing but `require`. Cleaning stays off because `lib/` also holds the Host
 * bundle and the Typert artifacts of the preceding build.
 */
const PACKAGE = 'dsh-outpost-plugin'

export default defineConfig({
  entry: { client: 'src/client/index.ts' },
  format: 'cjs',
  platform: 'browser',
  outDir: 'lib',
  outExtensions: () => ({ js: '.js' }),
  clean: false,
  external: [/^react(?:\/|$)/, /^@deepseek-ai\//, /^dsh-outpost-plugin(\/|$)/],
  banner: () => [
    `window.__ModuleLoader__.load({ id: ${JSON.stringify(PACKAGE)}, factory: (require) => {`,
    'var module = { exports: {} }; var exports = module.exports;',
  ].join('\n'),
  footer: 'return module.exports; } });',
})
