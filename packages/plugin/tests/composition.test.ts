import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { RemoteSetup } from 'dsh-outpost-core'
import { fakeHost, fakeRunner } from '../../core/tests/fake-host.ts'import { fakeTunnelSpawner } from './fake-tunnel.ts'
// The built bundle: Node's type stripping cannot run decorators, which tsdown lowers.
import Outpost, { toRemoteError } from '../lib/index.js'

/** Boot the real Typert registry and the plugin over a scripted host. */
async function boot(overrides: Partial<Parameters<typeof fakeHost>[0]> = {}) {
  const state = fakeHost(overrides)
  const tunnel = fakeTunnelSpawner()
  const ctx = new Context()
  await ctx.plugin(TypertRegistry)
  ctx.provide('outpostTransport', fakeRunner(state))
  ctx.provide('outpostTunnelSpawner', tunnel.spawner)
  await ctx.plugin(Outpost, { hosts: [{ id: 'wsl', host: 'box', acceptUnknownHost: true }], connectTimeoutMs: 5000 })
  return { ctx, state, tunnel, outpost: ctx.outpost }
}

test('the plugin mounts under the Typert registry and lists its hosts', async () => {
  const { outpost } = await boot()
  assert.deepEqual(await outpost.list(), [{ id: 'wsl', host: 'box', user: '', configured: true, running: false }])
})

test('setup streams every phase, installs dsh, starts it and forwards a port', async () => {
  const { outpost, state, tunnel } = await boot()
  const frames = []
  for await (const frame of outpost.setup({ id: 'wsl' }, new AbortController().signal)) frames.push(frame)
  const phases = frames.flatMap(frame => (frame.kind === 'progress' ? [frame.phase] : []))
  assert.deepEqual(phases, ['trust', 'trust', 'connect', 'probe', 'probe', 'install', 'configure', 'configure', 'start', 'start', 'tunnel', 'ready'])
  const last = frames.at(-1)
  assert.equal(last?.kind, 'connected')
  if (last.kind === 'connected') {
    assert.equal(last.connection.pid, 4242)
    assert.equal(last.connection.port, 3080)
    assert.match(last.connection.localUrl ?? '', /^http:\/\/127\.0\.0\.1:\d+\/\?token=tok123$/)
  }
  assert.equal(state.dshVersion, '0.2.3-alpha.4')
  assert.equal(tunnel.spawns(), 1)
  assert.equal((await outpost.list())[0]?.running, true)
})

test('connect reuses the running runtime and status reports it', async () => {
  const { outpost, state } = await boot({ dshVersion: '0.2.3-alpha.4', runtime: { pid: 7, url: 'http://127.0.0.1:4000/?token=t' } })
  const connected = await outpost.connect({ id: 'wsl' }, new AbortController().signal)
  assert.equal(connected.connection.pid, 7)
  const status = await outpost.status({ id: 'wsl' }, new AbortController().signal)
  assert.equal(status.running, true)
  assert.equal(status.connection?.pid, 7)
  assert.ok(!state.commands.some(command => command.includes('nohup')))
  assert.equal((await outpost.stop({ id: 'wsl' }, new AbortController().signal)).stopped, true)
  assert.equal((await outpost.list())[0]?.running, false)
})

test('probe reports the host facts and failures carry the core error code', async () => {
  const { outpost } = await boot({ unreachable: true })
  await assert.rejects(outpost.probe({ id: 'wsl' }, new AbortController().signal),
    (error: unknown) => (error as { code?: string }).code === 'outpost/failed' && (error as { details?: { code?: string } }).details?.code === 'SSH_FAILED')
  await assert.rejects(outpost.status({ id: 'nope' }, new AbortController().signal),
    (error: unknown) => (error as { details?: { code?: string } }).details?.code === 'UNKNOWN_HOST')
})

test('toRemoteError maps core failures and passes other errors through', async () => {
  const { RemoteError: CoreError } = await import('dsh-outpost-core')
  const mapped = toRemoteError(new CoreError('HOST_KEY_UNTRUSTED', 'untrusted', { fingerprints: ['SHA256:A'], hint: 'verify' })) as { code?: string; details?: Record<string, unknown> }
  assert.equal(mapped.code, 'outpost/failed')
  assert.equal(mapped.details?.code, 'HOST_KEY_UNTRUSTED')
  assert.deepEqual(mapped.details?.fingerprints, ['SHA256:A'])
  assert.equal(mapped.details?.hint, 'verify')
  const plain = new Error('plain')
  assert.equal(toRemoteError(plain), plain)
})

test('dispose closes every open forwarding', async () => {
  const state = fakeHost()
  const tunnel = fakeTunnelSpawner()
  const ctx = new Context()
  await ctx.plugin(TypertRegistry)
  ctx.provide('outpostTransport', fakeRunner(state))
  ctx.provide('outpostTunnelSpawner', tunnel.spawner)
  const fiber = await ctx.plugin(Outpost, { hosts: [{ id: 'wsl', host: 'box', acceptUnknownHost: true }], connectTimeoutMs: 5000 })
  for await (const _ of ctx.outpost.setup({ id: 'wsl' }, new AbortController().signal)) void _
  assert.equal(tunnel.spawns(), 1)
  await fiber.dispose()
  assert.equal((await ctx.outpost.list())[0]?.running, false)
})
