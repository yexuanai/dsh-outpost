import { defineConfig } from 'tsdown'
import { decoratorPlugin, typertPlugin } from '@deepseek-ai/dsh-typert-generator/tsdown'

/** Bundles the Host service and emits this package's Typert artifacts in package mode. */
export default defineConfig({
  entry: { index: 'src/index.ts', 'types/types': 'src/types.ts' },
  tsconfig: 'tsconfig.host.json',
  format: 'esm',
  platform: 'node',
  outDir: 'lib',
  outExtensions: () => ({ js: '.js' }),
  dts: true,
  plugins: [decoratorPlugin(), typertPlugin()],
})
