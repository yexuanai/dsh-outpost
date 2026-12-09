import assert from 'node:assert/strict'
import { test } from 'node:test'
import { probeScript } from '../src/probe.ts'
import { RemoteSetup } from '../src/setup.ts'
import { SshClient } from '../src/ssh.ts'
import { fakeHost, fakeRunner } from './fake-host.ts'

test('probeScript inspects the chosen Node instead of the one on PATH', () => {
  assert.match(probeScript(), /command -v node/)
  const chosen = probeScript('/home/syx/.local/node24/bin/node')
  assert.ok(!chosen.includes('command -v node'))
  assert.match(chosen, /test -x '\/home\/syx\/\.local\/node24\/bin\/node' && echo '\/home\/syx\/\.local\/node24\/bin\/node'/)
})

test('setup with nodePath installs through that Node and records it for later starts', async () => {
  const state = fakeHost()
  const setup = new RemoteSetup(new SshClient({ host: 'box', acceptUnknownHost: true }, fakeRunner(state)))
  await setup.setup({ version: '0.2.3-alpha.4', nodePath: '/home/syx/.local/node24/bin/node', tunnel: false })
  const probe = state.commands.find(command => command.includes('uname -s'))!
  assert.match(probe, /\.local\/node24\/bin\/node/)
  const install = state.commands.find(command => command.includes('install --global'))!
  assert.match(install, /export PATH="\$NODE_DIR:\$PATH"/)
  assert.match(install, /env\.sh"/)
  const start = state.commands.find(command => command.includes('nohup'))!
  assert.match(start, /\. '\/home\/dev\/\.dsh-outpost\/env\.sh'/)
})
