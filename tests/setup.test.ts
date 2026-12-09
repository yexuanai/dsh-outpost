import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RemoteError } from '../src/errors.ts'
import { RemoteSetup, describeProbe, localUrlFor } from '../src/setup.ts'
import { SshClient } from '../src/ssh.ts'
import type { SetupProgress } from '../src/types.ts'
import { fakeHost, fakeRunner, type FakeHostState } from './fake-host.ts'

function harness(state: FakeHostState) {
  const client = new SshClient({ host: 'box', acceptUnknownHost: true }, fakeRunner(state))
  const progress: SetupProgress[] = []
  const setup = new RemoteSetup(client, event => { progress.push(event) })
  return { setup, progress, state }
}

test('setup installs dsh with npm, starts it and reports every phase in order', async () => {
  const { setup, progress, state } = harness(fakeHost())
  const connection = await setup.setup({ version: '0.2.3-alpha.4', env: { DEEPSEEK_API_KEY: 'k' }, tunnel: false })
  assert.equal(state.dshVersion, '0.2.3-alpha.4')
  assert.equal(connection.pid, 4242)
  assert.equal(connection.port, 3080)
  assert.equal(connection.token, 'tok123')
  assert.equal(connection.url, 'http://127.0.0.1:3080/?token=tok123')
  assert.deepEqual(progress.map(event => event.phase), ['trust', 'trust', 'connect', 'probe', 'probe', 'install', 'configure', 'configure', 'start', 'start', 'ready'])
  const startCommand = state.commands.find(command => command.includes('nohup'))!
  assert.match(startCommand, /export DSH_HOME='\/home\/dev\/.dsh-outpost\/home'/)
  assert.match(startCommand, /export DEEPSEEK_API_KEY='k'/)
  assert.match(startCommand, /--profile 'web' --no-open --host 127\.0\.0\.1 --port 0/)
})

test('setup reuses a matching dsh and an already running runtime', async () => {
  const { setup, progress, state } = harness(fakeHost({
    dshVersion: '0.2.3-alpha.4',
    runtime: { pid: 7, url: 'http://127.0.0.1:4000/?token=t' },
  }))
  const connection = await setup.setup({ version: '0.2.3-alpha.4', tunnel: false })
  assert.equal(connection.pid, 7)
  assert.ok(!state.commands.some(command => command.includes('npm install')))
  assert.ok(!state.commands.some(command => command.includes('nohup')))
  assert.ok(progress.some(event => event.phase === 'ready' && /already runs/.test(event.message)))
})

test('setup refuses a host whose dsh is newer than requested', async () => {
  const { setup } = harness(fakeHost({ dshVersion: '9.0.0' }))
  await assert.rejects(setup.setup({ version: '0.2.3-alpha.4', tunnel: false }),
    (error: unknown) => error instanceof RemoteError && error.code === 'DSH_VERSION_BLOCKED')
})

test('setup uploads an executable when the host has no Node', async () => {
  const { setup, state } = harness(fakeHost({ nodeVersion: undefined, npm: false }))
  await setup.setup({
    version: '0.2.3-alpha.4', method: 'executable', executablePath: './package.json', tunnel: false,
  })
  assert.ok(state.commands.some(command => command.includes('sha256sum -c')))
  assert.ok(state.uploaded instanceof Uint8Array && state.uploaded.length > 0)
  assert.equal(state.dshVersion, '0.0.0-sea')
})

test('setup explains that npm needs a supported Node and the executable method needs a file', async () => {
  const noNode = harness(fakeHost({ nodeVersion: 'v18.0.0' }))
  await assert.rejects(noNode.setup.setup({ version: '1.0.0', method: 'npm', tunnel: false }),
    (error: unknown) => error instanceof RemoteError && error.code === 'NODE_UNSUPPORTED')
  const missing = harness(fakeHost({ nodeVersion: undefined }))
  await assert.rejects(missing.setup.setup({ version: '1.0.0', tunnel: false }),
    (error: unknown) => error instanceof RemoteError && error.code === 'INVALID_ARGUMENT')
})

test('setup refuses unsupported platforms', async () => {
  const { setup } = harness(fakeHost({ platform: 'win32' }))
  await assert.rejects(setup.setup({ version: '1.0.0', tunnel: false }),
    (error: unknown) => error instanceof RemoteError && error.code === 'UNSUPPORTED_PLATFORM')
})

test('connect starts dsh only when nothing runs, and stop reports what it did', async () => {
  const { setup, state } = harness(fakeHost({ dshVersion: '0.2.3-alpha.4' }))
  const first = await setup.connect({ tunnel: false })
  assert.equal(first.pid, 4242)
  const second = await setup.connect({ tunnel: false })
  assert.equal(second.pid, 4242)
  assert.equal(state.commands.filter(command => command === 'STARTED').length, 1)
  assert.equal(await setup.stop(), true)
  const status = await setup.status()
  assert.equal(status.running, false)
  assert.equal(status.report.dshVersion, '0.2.3-alpha.4')
})

test('an unreachable host fails in the connect phase, after its key was scanned', async () => {
  const { setup, progress } = harness(fakeHost({ unreachable: true }))
  await assert.rejects(setup.setup({ version: '1.0.0', tunnel: false }),
    (error: unknown) => error instanceof RemoteError && error.code === 'SSH_FAILED' && typeof error.detail?.hint === 'string')
  assert.equal(progress.at(-1)?.phase, 'connect')
})

test('localUrlFor keeps the path and token of the launch URL', () => {
  assert.equal(localUrlFor({ localBaseUrl: 'http://127.0.0.1:50000' }, 'http://127.0.0.1:3080/?token=abc'), 'http://127.0.0.1:50000/?token=abc')
  assert.equal(localUrlFor({ localBaseUrl: 'http://127.0.0.1:50000' }, 'http://127.0.0.1:3080/app/?token=abc&x=1'), 'http://127.0.0.1:50000/app/?token=abc&x=1')
})

test('describeProbe names Node, dsh and the platform', () => {
  const { setup } = harness(fakeHost({ dshVersion: '1.2.3' }))
  void setup
  assert.match(describeProbe({ home: '/h', platform: 'linux', arch: 'arm64', nodeVersion: 'v22.0.0', nodeSatisfies: false, systemdUser: false, action: 'install', dshVersion: '1.2.3' }),
    /linux\/arm64, Node v22\.0\.0 \(unsupported\), dsh 1\.2\.3/)
  assert.match(describeProbe({ home: '/h', platform: 'linux', arch: 'x86_64', nodeSatisfies: false, systemdUser: false, action: 'install' }), /no Node, no dsh/)
})
