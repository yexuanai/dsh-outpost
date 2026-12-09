// Reproduces the Desktop activation of the outpost plugin in Electron's node mode
// (asar-aware), with the Host's own Context and Typert registry, to capture the stack.
import { pathToFileURL } from 'node:url'

const asar = pathToFileURL(process.argv[2]).href
const plugin = pathToFileURL(process.argv[3]).href
const { Context } = await import(`${asar}/dsh/node_modules/@deepseek-ai/cordis/lib/index.js`)
const { default: TypertRegistry } = await import(`${asar}/dsh/node_modules/@deepseek-ai/dsh-typert-registry/lib/index.js`)
const pluginModule = await import(plugin)
console.log('plugin exports:', Object.keys(pluginModule))
const Outpost = pluginModule.default ?? pluginModule.Outpost
const ctx = new Context()
await ctx.plugin(TypertRegistry)
try {
  await ctx.plugin(Outpost, { hosts: [] })
  console.log('activated:', typeof ctx.outpost, 'methods:', Object.getOwnPropertyNames(Object.getPrototypeOf(ctx.outpost)))
} catch (error) {
  console.error('ACTIVATION FAILED:', error)
}
process.exit(0)
