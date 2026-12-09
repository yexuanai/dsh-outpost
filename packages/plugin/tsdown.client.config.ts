import { defineConfig } from 'tsdown'

/**
 * Builds the browser half in the client module system's format: one script that
 * registers `{ id, factory }` through `window.__ModuleLoader__.load`, where the
 * factory receives the page's module loader as `require` and returns the
 * module's exports (see `packages/client/modules` in the dsh repository).
 * The page's shared module table answers React, zod and the `@deepseek-ai/dsh-client-*`
 * packages, and the factory must close over nothing but `require`. The
 * package's own generated Remote contribution and the protocol's pure
 * `remote-info` module are bundled: the module system serves only a package's
 * /client entry, and the protocol itself is not a module of the shared table.
 * Cleaning stays off because `lib/` also holds the Host bundle and the Typert
 * artifacts of the preceding build.
 */
const PACKAGE = 'dsh-outpost-plugin'
const BUNDLED_PROTOCOL = '@deepseek-ai/dsh-typert-protocol/remote-info'

export default defineConfig({
  entry: { client: 'src/client.ts' },
  format: 'cjs',
  platform: 'browser',
  outDir: 'lib',
  outExtensions: () => ({ js: '.js' }),
  clean: false,
  deps: { alwaysBundle: [BUNDLED_PROTOCOL] },
  external: id =>
    /^react(?:\/|$)/.test(id)
    || /^zod(?:\/|$)/.test(id)
    || (id.startsWith('@deepseek-ai/') && id !== BUNDLED_PROTOCOL),
  banner: () => [
    `window.__ModuleLoader__.load({ id: ${JSON.stringify(PACKAGE)}, factory: (require) => {`,
    'var module = { exports: {} }; var exports = module.exports;',
  ].join('\n'),
  footer: 'return module.exports; } });',
})
