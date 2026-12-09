// Smoke-loads the built client bundle the way the client module system would.
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

let manifest
const registered = []
const ctxDouble = {
  effect: f => f(),
  locale: { bind: () => k => k, register: () => () => {} },
  configForms: { whileServed: (ns, cb) => cb(new Set(ns)), get: () => ({ mutate: async () => true }) },
  slots: { inject: (slot, fn) => fn(), register: entry => registered.push(entry) },
  remote: { outpost: { list: () => Promise.resolve({ ok: true, value: [] }) }, $stream: () => ({}), $mount: async () => () => {} },
  get: name => (name === 'remote.settings' ? { mutate: async () => ({ ok: true, value: {} }) } : name === 'remote.outpost' ? { list: () => Promise.resolve({ ok: true, value: [] }), setup: () => ({}) } : undefined),
}
const requires = {
  react: { useState: v => [v, () => {}], useCallback: f => f, useEffect: () => {} },
  'react/jsx-runtime': { jsx: () => null, jsxs: () => null },
  '@deepseek-ai/dsh-client-ui-primitives': { Button: () => null, Input: () => null, Tag: () => null },
  zod: { z: {} },
  '@deepseek-ai/dsh-client-store': { createSnapshotStore: init => ({ set: () => {}, getSnapshot: () => init, subscribe: () => () => {} }) },
}
vm.runInNewContext(readFileSync(process.argv[2], 'utf8'), { window: { __ModuleLoader__: { load: m => { manifest = m } } }, console })
const exported = manifest.factory(id => {
  if (!(id in requires)) throw new Error(`unexpected require ${id}`)
  return requires[id]
})
console.log('exports:', Object.keys(exported).join(','), '| inject:', exported.inject.join(','))
exported.apply(ctxDouble)
await new Promise(resolve => setTimeout(resolve, 50))
for (const entry of registered) console.log(`slot: ${entry.name}/${entry.id} order=${entry.order} component=${typeof entry.component} inject=${typeof entry.inject()}`)
