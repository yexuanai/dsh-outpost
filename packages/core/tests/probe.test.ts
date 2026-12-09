import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RemoteError } from '../src/errors.ts'
import { decide, extractVersion, parseProbe, PROBE_SCRIPT } from '../src/probe.ts'
import { fakeHost, fakeRunner } from './fake-host.ts'
import { SshClient } from '../src/ssh.ts'

const line = (overrides: Record<string, string> = {}) => JSON.stringify({
  home: '/home/dev', platform: 'linux', arch: 'x86_64', nodePath: '/usr/bin/node', nodeVersion: 'v24.22.3',
  npmPath: '/usr/bin/npm', dshPath: '', dshVersion: '', systemdUser: 'no', ...overrides,
})

test('parseProbe reports a host without dsh as install', () => {
  const report = parseProbe(line(), '0.2.3-alpha.4')
  assert.equal(report.action, 'install')
  assert.equal(report.nodeSatisfies, true)
  assert.equal(report.dshVersion, undefined)
})

test('parseProbe decides reuse, upgrade and blocked from the installed version', () => {
  const dsh = (version: string) => line({ dshPath: '/home/dev/.dsh-outpost/bin/dsh', dshVersion: `dsh ${version}\n` })
  assert.equal(parseProbe(dsh('0.2.3-alpha.4'), '0.2.3-alpha.4').action, 'reuse')
  assert.equal(parseProbe(dsh('0.2.3-alpha.3'), '0.2.3-alpha.4').action, 'upgrade')
  assert.equal(parseProbe(dsh('0.2.4'), '0.2.3-alpha.4').action, 'blocked')
})

test('parseProbe flags unsupported Node, missing Node and unsupported platforms', () => {
  assert.equal(parseProbe(line({ nodeVersion: 'v22.1.0' }), '1.0.0').nodeSatisfies, false)
  assert.equal(parseProbe(line({ nodeVersion: '', nodePath: '' }), '1.0.0').nodePath, undefined)
  const report = parseProbe(line({ platform: 'win32' }), '1.0.0')
  assert.equal(report.action, 'blocked')
  assert.match(report.blockedReason ?? '', /unsupported platform/)
})

test('parseProbe rejects output that is not a probe result', () => {
  assert.throws(() => parseProbe('Permission denied\n', '1.0.0'), (error: unknown) => error instanceof RemoteError && error.code === 'PROBE_INVALID')
  assert.throws(() => parseProbe('{not json', '1.0.0'), (error: unknown) => error instanceof RemoteError && error.code === 'PROBE_INVALID')
})

test('extractVersion and decide handle malformed versions conservatively', () => {
  assert.equal(extractVersion('DeepSeek Harness 0.2.3-alpha.4\n'), '0.2.3-alpha.4')
  const base = parseProbe(line(), '1.0.0')
  assert.equal(decide({ ...base, dshPath: '/x', dshVersion: 'weird' }, '1.0.0').action, 'blocked')
})

test('the probe script runs through the client and reports the fake host', async () => {
  const state = fakeHost()
  const client = new SshClient({ host: 'box' }, fakeRunner(state))
  const report = parseProbe(await client.runChecked(PROBE_SCRIPT), '0.2.3-alpha.4')
  assert.equal(report.home, '/home/dev')
  assert.equal(report.action, 'install')
  assert.match(state.commands[0] ?? '', /uname -s/)
})
