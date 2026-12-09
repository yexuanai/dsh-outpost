import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_DSH_VERSION, main, parseArgs, renderError } from '../src/cli.ts'
import { RemoteError } from 'dsh-outpost-core'

test('parseArgs resolves the setup command with every option family', () => {
  const parsed = parseArgs(['setup', 'cloud', '--user', 'dev', '--port', '2222', '--identity', 'k', '--host-key', 'SHA256:AA', '--host-key', 'SHA256:BB',
    '--accept-new-host', '--version', '1.2.3', '--env', 'A=1', '--env', 'B=x=y', '--remote-port=3080', '--no-tunnel', '--open'])
  assert.equal(parsed.command, 'setup')
  assert.equal(parsed.target.host, 'cloud')
  assert.equal(parsed.target.user, 'dev')
  assert.equal(parsed.target.port, 2222)
  assert.deepEqual(parsed.target.hostKeys, ['SHA256:AA', 'SHA256:BB'])
  assert.equal(parsed.target.acceptUnknownHost, true)
  assert.equal(parsed.setup.version, '1.2.3')
  assert.deepEqual(parsed.setup.env, { A: '1', B: 'x=y' })
  assert.equal(parsed.connect.remotePort, 3080)
  assert.equal(parsed.connect.tunnel, false)
  assert.equal(parsed.open, true)
})

test('parseArgs applies defaults and validates its input', () => {
  const status = parseArgs(['status', 'box'])
  assert.equal(status.setup.version, DEFAULT_DSH_VERSION)
  assert.equal(status.connect.name, 'box')
  assert.throws(() => parseArgs(['setup']), (error: unknown) => error instanceof RemoteError && error.code === 'INVALID_ARGUMENT')
  assert.throws(() => parseArgs(['setup', 'box', '--method', 'curl']), (error: unknown) => error instanceof RemoteError)
  assert.throws(() => parseArgs(['setup', 'box', '--env', 'NOVALUE']), (error: unknown) => error instanceof RemoteError)
  assert.throws(() => parseArgs(['setup', 'box', '--port', '70000']), (error: unknown) => error instanceof RemoteError)
  assert.throws(() => parseArgs(['fly', 'box']), (error: unknown) => error instanceof RemoteError)
  assert.throws(() => parseArgs(['setup', 'box', '--version']), (error: unknown) => error instanceof RemoteError)
})

test('main prints usage and reports argument errors through the exit code', async () => {
  const out: string[] = []
  const err: string[] = []
  const io = { out: (line: string) => { out.push(line) }, err: (line: string) => { err.push(line) } }
  assert.equal(await main(['help'], io), 0)
  assert.match(out.join('\n'), /Usage:/)
  assert.equal(await main(['setup'], io), 1)
  assert.match(err.join('\n'), /error \[INVALID_ARGUMENT\]: setup needs a host/)
  assert.equal(await main([], io), 0)
})

test('renderError shows hints, remote output and fingerprints', () => {
  const text = renderError(new RemoteError('HOST_KEY_UNTRUSTED', 'untrusted', { fingerprints: ['SHA256:A'], hint: 'verify it' }))
  assert.match(text, /error \[HOST_KEY_UNTRUSTED\]: untrusted/)
  assert.match(text, /hint: verify it/)
  assert.match(text, /  SHA256:A/)
  assert.match(renderError(new Error('boom')), /error: boom/)
})
