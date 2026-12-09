import { defineConfig } from 'tsdown'
import { decoratorPlugin, typertPlugin } from '@deepseek-ai/dsh-typert-generator/tsdown'

/** Bundles the Host service and emits this package's Typert artifacts in package mode. */
export default defineConfig({
  entry: 'src/index.ts',
  format: 'esm',
  platform: 'node',
  dts: true,
  plugins: [decoratorPlugin(), typertPlugin()],
})
