/**
 * A scripted remote host for tests.
 *
 * The fake answers the SSH argv the client builds: the last argument is the
 * remote command for `ssh`, or the program is `ssh-keyscan` / `ssh-keygen`.
 */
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
  /** Every remote command the host received, in order. */
  commands: string[]
  /** Whether `ssh-keygen -F` finds the host in known_hosts. */
  known: boolean
  /** Fingerprints the host offers. */
  fingerprints: string[]
  /** Whether commands should fail (simulating an unreachable host). */
  unreachable: boolean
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
    ...overrides,
  }
}

const ok = (stdout = ''): RunResult => ({ code: 0, stdout, stderr: '', timedOut: false })
const fail = (stderr: string): RunResult => ({ code: 255, stdout: '', stderr, timedOut: false })

/** Build a runner that simulates `state`. */
export function fakeRunner(state: FakeHostState): CommandRunner {
  return async (argv, options?: RunOptions) => {
    const program = argv[0]!
    const last = argv[argv.length - 1] ?? ''
    if (program === 'ssh-keyscan') {
      return ok(`# host:443\nhost ssh-ed25519 AAAA\nhost ecdsa-sha2-nistp256 BBBB\n`)
    }
    if (program === 'ssh-keygen' && argv.includes('-F')) {
      return state.known ? ok('host ssh-ed25519 AAAA') : { ...fail(''), code: 1 }
    }
    if (program === 'ssh-keygen' && argv.includes('-lf')) {
      return ok(`256 SHA256:AAAA ssh-ed25519 (ED25519)\n256 SHA256:BBBB ecdsa-sha2-nistp256 (ECDSA)\n`)
    }
    // ssh: the remote command is the last argument.
    state.commands.push(last)
    if (state.unreachable) return fail('ssh: connect to host port 22: Connection refused')
    if (last === 'true') return ok()
    if (last.includes(`printf '{"home"`)) {
      const nodePath = state.nodeVersion === undefined ? '' : '/usr/bin/node'
      const npmPath = state.npm ? '/usr/bin/npm' : ''
      const dshPath = state.dshVersion === undefined ? '' : `${state.home}/.dsh-outpost/bin/dsh`
      const dshVersion = state.dshVersion ?? ''
      return ok(`{"home":"${state.home}","platform":"${state.platform}","arch":"${state.arch}","nodePath":"${nodePath}","nodeVersion":"${state.nodeVersion ?? ''}","npmPath":"${npmPath}","dshPath":"${dshPath}","dshVersion":"${dshVersion}","systemdUser":"no"}\n`)
    }
    if (last.includes('echo stopped')) {
      state.runtime = undefined
      return ok('stopped\n')
    }
    if (last.includes('npm') && last.includes('install --global --prefix')) {
      const version = /@deepseek-ai\/dsh@([^ ']+)/.exec(last)?.[1]
      state.dshVersion = version
      return ok(`${version}\n`)
    }
    if (last.includes('cat > "$TMP"')) {
      state.uploaded = options?.stdin instanceof Uint8Array ? options.stdin : undefined
      state.dshVersion = '0.0.0-sea'
      return ok('0.0.0-sea\n')
    }
    if (last.includes('echo $! >')) {
      if (state.runtime === undefined) {
        state.runtime = { pid: 4242, url: 'http://127.0.0.1:3080/?token=tok123' }
        state.commands.push('STARTED')
      }
      return ok(JSON.stringify(state.runtime) + '\n')
    }
    if (last.includes('echo stopped')) {
      state.runtime = undefined
      return ok('stopped\n')
    }
    if (last.includes('echo none; exit 0')) {
      return ok(state.runtime === undefined ? 'none' : JSON.stringify(state.runtime) + '\n')
    }
    if (last.includes('tail -n')) return ok('log line\n')
    return fail(`fake host: unhandled command:\n${last}`)
  }
}
