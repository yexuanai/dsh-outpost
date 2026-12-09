// End-to-end check of the outpost Host half under the Desktop's own runtime (Electron node mode,
// asar-aware): activate the plugin with a real host configuration through the real Typert registry,
// then call its Remote methods against the live WSL host the way the Gateway does.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const asar = pathToFileURL(process.argv[2]).href
const plugin = pathToFileURL(process.argv[3]).href
const hosts = JSON.parse(readFileSync(process.argv[4], 'utf8'))

const { Context } = await import(`${asar}/dsh/node_modules/@deepseek-ai/cordis/lib/index.js`)
const { default: TypertRegistry } = await import(`${asar}/dsh/node_modules/@deepseek-ai/dsh-typert-registry/lib/index.js`)
const { Outpost } = await import(plugin)

const ctx = new Context()
await ctx.plugin(TypertRegistry)
// The Loader applies the schema once to the raw row config; so does ctx.plugin here.
const config = { hosts, connectTimeoutMs: 60000 }
const fiber = await ctx.plugin(Outpost, config)
const outpost = ctx.outpost
const call = async (method, args) => {
  try {
    const value = await outpost[method].call(outpost, ...args)
    return { ok: true, value }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error), details: error?.details }
  }
}
console.log('list:', JSON.stringify(await call('list', [])))
console.log('probe:', JSON.stringify(await call('probe', [{ id: hosts[0]?.id }, new AbortController().signal])).slice(0, 600))
console.log('status:', JSON.stringify(await call('status', [{ id: hosts[0]?.id }, new AbortController().signal])).slice(0, 300))
const connected = await call('connect', [{ id: hosts[0]?.id }, new AbortController().signal])
console.log('connect:', JSON.stringify({ ok: connected.ok, error: connected.error, localUrl: connected.value?.connection?.localUrl, port: connected.value?.connection?.port }))
const stopped = await call('stop', [{ id: hosts[0]?.id }, new AbortController().signal])
console.log('stop:', JSON.stringify(stopped))
await fiber.dispose()
process.exit(0)
