/**
 * A scripted remote host for tests.
 *
 * The fake answers the SSH argv the client builds: the last argument is the
 * remote command for `ssh` (wrapped as `sh -c '<script>'`), or the program is
 * `ssh-keyscan` / `ssh-keygen`.
 */
import { writeFileSync } from 'node:fs'
import type { CommandRunner, RunOptions, RunResult } from '../src/runner.ts'

/** State of the simulated host. */
export interface FakeHostState {
  home: string
  platform: string
  arch: string
  nodeVersion: string | undefined
  npm: boolean
  dshVersion: string | undefined
  /** Runtime record the host returns, or undefined when nothing runs. */
  runtime: { pid: number; url: string } | undefined
  /** Every remote script the host received, in order. */
  commands: string[]
  /** Whether `ssh-keygen -F` finds the host in known_hosts. */
  known: boolean
  /** Fingerprints the host offers. */
  fingerprints: string[]
  /** Whether commands should fail (simulating an unreachable host). */
  unreachable: boolean
  /** Whether `ssh-keyscan` cannot negotiate with the host (as an old keyscan against a new server). */
  keyscanBroken: boolean
  /** Standard input the executable upload received. */
  uploaded?: Uint8Array | undefined
}

/** A fresh host with Node but no dsh. */
export function fakeHost(overrides: Partial<FakeHostState> = {}): FakeHostState {
  return {
    home: '/home/dev',
    platform: 'linux',
    arch: 'x86_64',
    nodeVersion: 'v24.22.3',
    npm: true,
    dshVersion: undefined,
    runtime: undefined,
    commands: [],
    known: false,
    fingerprints: ['SHA256:AAAA', 'SHA256:BBBB'],
    unreachable: false,
    keyscanBroken: false,
    ...overrides,
  }
}

const ok = (stdout = ''): RunResult => ({ code: 0, stdout, stderr: '', timedOut: false })
const fail = (stderr: string): RunResult => ({ code: 255, stdout: '', stderr, timedOut: false })

/** Recover the script the client wrapped as `sh -c '<script>'`. */
export function unwrapSh(last: string): string {
  const prefix = "sh -c '"
  if (!last.startsWith(prefix) || !last.endsWith("'")) return last
  return last.slice(prefix.length, -1).replaceAll(`'"'"'`, `'`)
}

/** Build a runner that simulates `state`. */
export function fakeRunner(state: FakeHostState): CommandRunner {
  return async (argv, options?: RunOptions) => {
    const program = argv[0]!
    const last = argv[argv.length - 1] ?? ''
    if (program === 'ssh-keyscan') {
      if (state.keyscanBroken) return fail('choose_kex: unsupported KEX method sntrup761x25519-sha512@openssh.com')
      return ok('# host:443\nhost ssh-ed25519 AAAA\nhost ecdsa-sha2-nistp256 BBBB\n')
    }
    if (program === 'ssh-keygen' && argv.includes('-F')) {
      return state.known ? ok('host ssh-ed25519 AAAA') : { ...fail(''), code: 1 }
    }
    if (program === 'ssh-keygen' && argv.includes('-lf')) {
      const stdin = typeof options?.stdin === 'string' ? options.stdin : ''
      // One fingerprint per input line, keyed by the public key blob it carries.
      const rows = stdin.split('\n').filter(line => line.trim() !== '').map(line => (line.includes('BBBB') ? 'BBBB' : 'AAAA'))
      return ok(rows.length === 0
        ? '256 SHA256:AAAA ssh-ed25519 (ED25519)\n256 SHA256:BBBB ecdsa-sha2-nistp256 (ECDSA)\n'
        : rows.map(row => `256 SHA256:${row} host (ED25519)\n`).join(''))
    }
    // An unauthenticated handshake scan: ssh records the offered key in the temporary known_hosts file.
    const scanFile = argv.find(arg => arg.startsWith('UserKnownHostsFile='))
    if (scanFile !== undefined && unwrapSh(last) === 'true') {
      writeFileSync(scanFile.slice('UserKnownHostsFile='.length), 'host ssh-ed25519 AAAA\nhost ecdsa-sha2-nistp256 BBBB\n')
      return { ...fail('Permission denied'), code: 255 }
    }
    // ssh: remember the script the client sent.
    const command = unwrapSh(last)
    state.commands.push(command)
    if (state.unreachable) return fail('ssh: connect to host port 22: Connection refused')
    if (command === 'true') return ok()
    if (command.includes(`printf '{"home"`)) {
      const nodePath = state.nodeVersion === undefined ? '' : '/usr/bin/node'
      const npmPath = state.npm ? '/usr/bin/npm' : ''
      const dshPath = state.dshVersion === undefined ? '' : `${state.home}/.dsh-outpost/bin/dsh`
      const dshVersion = state.dshVersion ?? ''
      return ok(`{"home":"${state.home}","platform":"${state.platform}","arch":"${state.arch}","nodePath":"${nodePath}","nodeVersion":"${state.nodeVersion ?? ''}","npmPath":"${npmPath}","dshPath":"${dshPath}","dshVersion":"${dshVersion}","systemdUser":"no"}\n`)
    }
    if (command.includes('install --global --prefix')) {
      const version = /@deepseek-ai\/dsh@([^ ']+)/.exec(command)?.[1]
      state.dshVersion = version
      return ok(`${version}\n`)
    }
    if (command.includes('cat > "$TMP"')) {
      state.uploaded = options?.stdin instanceof Uint8Array ? options.stdin : undefined
      state.dshVersion = '0.0.0-sea'
      return ok('0.0.0-sea\n')
    }
    if (command.includes('echo $! >')) {
      if (state.runtime === undefined) {
        state.runtime = { pid: 4242, url: 'http://127.0.0.1:3080/?token=tok123' }
        state.commands.push('STARTED')
      }
      return ok(JSON.stringify(state.runtime) + '\n')
    }
    if (command.includes('echo stopped')) {
      state.runtime = undefined
      return ok('stopped\n')
    }
    if (command.includes('echo none; exit 0')) {
      return ok(state.runtime === undefined ? 'none' : JSON.stringify(state.runtime) + '\n')
    }
    if (command.includes('tail -n')) return ok('log line\n')
    return fail(`fake host: unhandled command:\n${command}`)
  }
}
