import { defineConfig } from 'tsdown'

/**
 * Builds the browser half in the client module system's format: one script that
 * registers `{ id, factory }` through `window.__ModuleLoader__.load`, where the
 * factory receives the page's module loader as `require` and returns the
 * module's exports (see `packages/client/modules` in the dsh repository).
 * Every dsh dependency stays external: the page's shared module table answers
 * React and the `@deepseek-ai/dsh-client-*` packages, and the factory must
 * close over nothing but `require`. The package's own generated Remote
 * contribution is bundled, because the module system serves only the /client
 * entry of a package. Cleaning stays off because `lib/` also holds the Host
 * bundle and the Typert artifacts of the preceding build.
 */
const PACKAGE = 'dsh-outpost-plugin'

/**
 * The page's shared module table answers the protocol by its package name only;
 * the generated Remote client imports its `remote-info` subpath, which the same
 * root export provides.
 */
const protocolSubpath = {
  name: 'dsh-outpost-protocol-subpath',
  transform(code: string, id: string) {
    if (!id.endsWith('typert.remote-client.js')) return undefined
    return code.replaceAll('@deepseek-ai/dsh-typert-protocol/remote-info', '@deepseek-ai/dsh-typert-protocol')
  },
}

export default defineConfig({
  entry: { client: 'src/client.ts' },
  format: 'cjs',
  platform: 'browser',
  outDir: 'lib',
  outExtensions: () => ({ js: '.js' }),
  clean: false,
  external: [/^react(?:\/|$)/, /^@deepseek-ai\//, /^zod(?:\/|$)/],
  plugins: [protocolSubpath],
  banner: () => [
    `window.__ModuleLoader__.load({ id: ${JSON.stringify(PACKAGE)}, factory: (require) => {`,
    'var module = { exports: {} }; var exports = module.exports;',
  ].join('\n'),
  footer: 'return module.exports; } });',
})
