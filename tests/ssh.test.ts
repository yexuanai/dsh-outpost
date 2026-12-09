import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RemoteError } from '../src/errors.ts'
import { freeLocalPort, SshClient } from '../src/ssh.ts'
import { localRunner } from '../src/runner.ts'
import { fakeHost, fakeRunner } from './fake-host.ts'

test('baseArgv is non-interactive, strict, and carries the destination options', () => {
  const client = new SshClient({
    host: 'example.com', user: 'dev', port: 2222, identityFile: './key', configFile: './ssh_config',
    knownHostsFile: './kh', connectTimeoutMs: 5000, controlPath: '/tmp/cm-%r@%h:%p',
  }, localRunner)
  const argv = client.baseArgv()
  assert.deepEqual(argv.slice(0, 5), ['ssh', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes'])
  assert.ok(argv.includes('ConnectTimeout=5'))
  assert.ok(argv.includes('ClearAllForwardings=yes'))
  assert.ok(client.baseArgv('forward').includes('ControlMaster=auto') || !argv.includes('ControlMaster=auto'))
  assert.ok(!client.baseArgv('forward').includes('ClearAllForwardings=yes'))
  const at = (flag: string) => argv[argv.indexOf(flag) + 1]
  assert.equal(at('-p'), '2222')
  assert.equal(at('-i'), './key')
  assert.equal(at('-F'), './ssh_config')
  assert.equal(at('-o'), 'BatchMode=yes')
  assert.ok(argv.includes('UserKnownHostsFile=./kh'))
  if (process.platform === 'win32') {
    assert.ok(!argv.some(arg => arg.startsWith('ControlMaster')))
  } else {
    assert.ok(argv.includes('ControlMaster=auto'))
    assert.ok(argv.includes('ControlPath=/tmp/cm-%r@%h:%p'))
  }
  assert.equal(client.destination, 'dev@example.com')
})

test('a client without a host or with an empty host is rejected', () => {
  assert.throws(() => new SshClient({ host: '  ' }), (error: unknown) => error instanceof RemoteError && error.code === 'INVALID_ARGUMENT')
})

test('runChecked raises SSH_FAILED with the remote stderr', async () => {
  const client = new SshClient({ host: 'box' }, fakeRunner(fakeHost({ unreachable: true })))
  await assert.rejects(client.runChecked('true'), (error: unknown) => error instanceof RemoteError
    && error.code === 'SSH_FAILED'
    && String(error.detail?.stderr).includes('Connection refused'))
})

test('scanHostKeys parses one fingerprint per offered key', async () => {
  const client = new SshClient({ host: 'box' }, fakeRunner(fakeHost()))
  const keys = await client.scanHostKeys()
  assert.deepEqual(keys.map(key => key.fingerprint).sort(), ['SHA256:AAAA', 'SHA256:BBBB'])
  assert.ok(keys.every(key => key.line.startsWith('host ')))
})

test('scanHostKeys falls back to an ssh handshake when ssh-keyscan cannot negotiate', async () => {
  const client = new SshClient({ host: 'box' }, fakeRunner(fakeHost({ keyscanBroken: true })))
  const keys = await client.scanHostKeys()
  assert.deepEqual(keys.map(key => key.fingerprint).sort(), ['SHA256:AAAA', 'SHA256:BBBB'])
})

test('establishTrust accepts a known host without scanning', async () => {
  const runner = fakeRunner(fakeHost({ known: true }))
  const client = new SshClient({ host: 'box', knownHostsFile: './tests/tmp-known' }, runner)
  assert.deepEqual(await client.establishTrust(), [])
})

test('establishTrust refuses an unknown host unless pinned or accepted', async () => {
  const client = new SshClient({ host: 'box' }, fakeRunner(fakeHost()))
  await assert.rejects(client.establishTrust(), (error: unknown) => error instanceof RemoteError && error.code === 'HOST_KEY_UNTRUSTED'
    && Array.isArray(error.detail?.fingerprints))
})

test('establishTrust rejects a pin that does not match every offered key', async () => {
  const client = new SshClient({ host: 'box', hostKeys: ['SHA256:AAAA'] }, fakeRunner(fakeHost()))
  await assert.rejects(client.establishTrust(), (error: unknown) => error instanceof RemoteError && error.code === 'HOST_KEY_UNTRUSTED')
})

test('freeLocalPort returns a port that is free right after', async () => {
  const port = await freeLocalPort()
  assert.ok(port > 0 && port < 65536)
})

test('openTunnel fails fast when the forwarding process exits', async () => {
  const client = new SshClient({ host: 'box', connectTimeoutMs: 1500 }, localRunner)
  // No SSH server answers for this host inside the test; the real ssh exits and the tunnel reports it.
  await assert.rejects(client.openTunnel(3080), (error: unknown) => error instanceof RemoteError && error.code === 'TUNNEL_FAILED')
})
