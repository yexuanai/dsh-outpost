/**
 * SSH client: trusted host keys, remote command execution and port forwarding.
 *
 * Every connection runs with `BatchMode` and strict host-key checking, so a
 * missing credential or an untrusted host fails instead of prompting.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createConnection, createServer } from 'node:net'
import { appendFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { RemoteError } from './errors.ts'
import { shq } from './posix.ts'
import { localRunner, type CommandRunner, type RunOptions, type RunResult } from './runner.ts'
import type { SshTarget } from './types.ts'

/** Default connection and command deadline. */
const DEFAULT_TIMEOUT_MS = 30_000

/** An open local port forwarding to the remote host. */
export interface Tunnel {
  /** Local port bound on 127.0.0.1. */
  localPort: number
  /** `http://127.0.0.1:<localPort>`. */
  localBaseUrl: string
  /** Close the forwarding and wait for the SSH process to exit. */
  close(): Promise<void>
}

/** One scanned host key line, as `ssh-keyscan` prints it. */
export interface ScannedHostKey {
  /** `ssh-ed25519`, `ecdsa-sha2-nistp256`, `ssh-rsa`, ... */
  keyType: string
  /** `SHA256:` fingerprint reported by `ssh-keygen -lf`. */
  fingerprint: string
  /** Raw `ssh-keyscan` line, suitable for a `known_hosts` file. */
  line: string
}

/** Starts the forwarding process; tests substitute one that listens locally. */
export type TunnelSpawner = (argv: readonly string[]) => ChildProcess

/** SSH destination with the resolved local executable paths. */
export class SshClient {
  readonly target: SshTarget
  private readonly runner: CommandRunner
  private readonly spawnTunnel: TunnelSpawner

  constructor(target: SshTarget, runner: CommandRunner = localRunner, spawnTunnel: TunnelSpawner = argv => spawn(argv[0]!, argv.slice(1), { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })) {
    if (target.host.trim() === '') throw new RemoteError('INVALID_ARGUMENT', 'ssh target needs a host')
    this.target = target
    this.runner = runner
    this.spawnTunnel = spawnTunnel
  }

  /** Destination as passed to `ssh`: `user@host` or the configured alias. */
  get destination(): string {
    return this.target.user === undefined ? this.target.host : `${this.target.user}@${this.target.host}`
  }

  /**
   * `ssh` arguments shared by every invocation: non-interactive, strict
   * host-key checking, a deadline, and the user's destination options.
   */
  baseArgv(mode?: { knownHostsFile: string } | 'forward' | undefined): string[] {
    const t = this.target
    const argv = [...(t.ssh ?? ['ssh'])]
    argv.push('-o', 'BatchMode=yes', '-o', typeof mode === 'object' ? 'StrictHostKeyChecking=no' : 'StrictHostKeyChecking=yes')
    argv.push('-o', `ConnectTimeout=${Math.max(1, Math.ceil((t.connectTimeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000))}`)
    // The user's ssh configuration must not add forwardings of its own, except to the tunnel that owns them.
    if (mode !== 'forward') argv.push('-o', 'ClearAllForwardings=yes')
    if (t.port !== undefined) argv.push('-p', String(t.port))
    if (t.identityFile !== undefined) argv.push('-i', t.identityFile)
    if (t.configFile !== undefined) argv.push('-F', t.configFile)
    const knownHostsFile = typeof mode === 'object' ? mode.knownHostsFile : t.knownHostsFile
    if (knownHostsFile !== undefined) argv.push('-o', `UserKnownHostsFile=${knownHostsFile}`)
    // Windows OpenSSH does not support ControlMaster; a socket path there would fail every call.
    if (t.controlPath !== undefined && process.platform !== 'win32') {
      argv.push('-o', 'ControlMaster=auto', '-o', `ControlPath=${t.controlPath}`, '-o', 'ControlPersist=600')
    }
    return argv
  }

  /**
   * Run one remote command; resolves even when the command exits non-zero.
   * The command runs under POSIX `sh`, whatever login shell the user has.
   */
  async run(command: string, options?: RunOptions): Promise<RunResult> {
    const argv = [...this.baseArgv(), this.destination, `sh -c ${shq(command)}`]
    const result = await this.runner(argv, { timeoutMs: this.target.connectTimeoutMs ?? DEFAULT_TIMEOUT_MS, ...options })
    if (result.timedOut) {
      throw new RemoteError('SSH_FAILED', `ssh ${this.destination}: timed out`, { stderr: result.stderr })
    }
    return result
  }

  /** Run one remote command and fail with `SSH_FAILED` unless it exits zero. */
  async runChecked(command: string, options?: RunOptions): Promise<string> {
    const result = await this.run(command, options)
    if (result.code !== 0) {
      throw new RemoteError('SSH_FAILED', `ssh ${this.destination}: exit ${result.code ?? 'signal'}`, { stderr: result.stderr.trim() })
    }
    return result.stdout
  }

  /**
   * Learn the host's public keys without authenticating. `ssh-keyscan` is
   * tried first; when it cannot negotiate with the server, an `ssh` handshake
   * with strict checking disabled records the offered key in a temporary
   * `known_hosts` file instead. Nothing learned here is trusted yet.
   */
  async scanHostKeys(): Promise<ScannedHostKey[]> {
    const t = this.target
    const timeoutMs = t.connectTimeoutMs ?? DEFAULT_TIMEOUT_MS
    const keyscan = [...(t.sshKeyscan ?? ['ssh-keyscan']), '-T', '5', '-t', 'ed25519,ecdsa,rsa']
    if (t.port !== undefined) keyscan.push('-p', String(t.port))
    keyscan.push(t.host)
    const scan = await this.runner(keyscan, { timeoutMs })
    let lines = scan.stdout.split('\n').map(line => line.trim()).filter(line => line !== '' && !line.startsWith('#'))
    let stderr = scan.stderr.trim()
    if (lines.length === 0) {
      const handshake = await this.scanThroughHandshake()
      lines = handshake.lines
      stderr = [stderr, handshake.stderr].filter(part => part !== '').join('\n')
    }
    if (lines.length === 0) {
      throw new RemoteError('SSH_FAILED', `cannot read the host key of ${t.host}`, { stderr })
    }
    // One fingerprint per line: some `ssh-keygen` builds omit the key type, so lines are never matched by type.
    const keys: ScannedHostKey[] = []
    for (const line of lines) {
      const [, , keyType] = /^(\S+)\s+(\S+)\s+(\S+)/.exec(line) ?? []
      if (keyType === undefined) continue
      const fingerprint = await this.runner([...(t.sshKeygen ?? ['ssh-keygen']), '-E', 'sha256', '-lf', '-'], { stdin: line + '\n' })
      const row = /^\d+\s+(SHA256:\S+)\s/.exec(fingerprint.stdout.trim())
      if (fingerprint.code !== 0 || row === null) {
        throw new RemoteError('SSH_FAILED', `ssh-keygen ${t.host}: cannot fingerprint the offered ${keyType} key`, { stderr: fingerprint.stderr.trim() })
      }
      keys.push({ keyType, fingerprint: row[1]!, line })
    }
    if (keys.length === 0) {
      throw new RemoteError('SSH_FAILED', `ssh-keygen ${t.host}: no key line could be read`, { stderr })
    }
    return keys
  }

  /** Record the offered key through one unauthenticated `ssh` handshake. */
  private async scanThroughHandshake(): Promise<{ lines: string[]; stderr: string }> {
    const t = this.target
    const dir = await mkdtemp(join(tmpdir(), 'dsh-outpost-scan-'))
    const file = join(dir, 'known_hosts')
    try {
      const result = await this.runner([...this.baseArgv({ knownHostsFile: file }), this.destination, 'true'], {
        timeoutMs: t.connectTimeoutMs ?? DEFAULT_TIMEOUT_MS,
      })
      const content = await readFile(file, 'utf8').catch(() => '')
      return { lines: content.split('\n').map(line => line.trim()).filter(line => line !== ''), stderr: result.stderr.trim() }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  /**
   * Ensure the host's key is trusted before any authenticated call.
   *
   * A host present in `knownHostsFile` is trusted as is; its key is never
   * re-trusted after a change. An unknown host is accepted when every offered
   * fingerprint is pinned in `hostKeys`, or when `acceptUnknownHost` is set;
   * its keys are appended to `knownHostsFile`, which the client then requires.
   */
  async establishTrust(): Promise<ScannedHostKey[]> {
    const t = this.target
    // Without an explicit file, trust is recorded in the user's default known_hosts, the file
    // ssh itself checks, so a later strict connection finds the key it was shown.
    const knownHostsFile = t.knownHostsFile ?? join(homedir(), '.ssh', 'known_hosts')
    const known = await this.runner([...(t.sshKeygen ?? ['ssh-keygen']), '-F', t.host, '-f', knownHostsFile], { timeoutMs: 5000 })
    if (known.code === 0) return []
    const scanned = await this.scanHostKeys()
    const pins = t.hostKeys ?? []
    const fingerprints = scanned.map(key => key.fingerprint)
    const pinned = pins.length > 0 && fingerprints.every(fingerprint => pins.includes(fingerprint))
    if (!pinned && t.acceptUnknownHost !== true) {
      throw new RemoteError('HOST_KEY_UNTRUSTED', `host key of ${t.host} is not trusted; verify the fingerprint out of band`, {
        fingerprints,
        hint: pins.length === 0
          ? 'pass hostKeys with the verified SHA256 fingerprint, or acceptUnknownHost for trust on first use'
          : 'the offered fingerprints differ from the pinned hostKeys',
      })
    }
    await mkdir(dirname(knownHostsFile), { recursive: true })
    await appendFile(knownHostsFile, scanned.map(key => key.line + '\n').join(''), { mode: 0o600 })
    return scanned
  }

  /**
   * Open `127.0.0.1:<localPort>` forwarding to the remote `127.0.0.1:<remotePort>`.
   * Resolves once the local port accepts TCP connections, or fails when the
   * SSH process exits first.
   */
  async openTunnel(remotePort: number): Promise<Tunnel> {
    const localPort = await freeLocalPort()
    const argv = [...this.baseArgv('forward'), '-o', 'ExitOnForwardFailure=yes', '-N', '-L', `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`, this.destination]
    let child: ReturnType<typeof spawn>
    try {
      child = this.spawnTunnel(argv)
    } catch (error) {
      throw new RemoteError('TUNNEL_FAILED', `ssh ${this.destination}: forwarding could not start (${(error as NodeJS.ErrnoException).code ?? 'error'})`, undefined, { cause: error })
    }
    let stderr = ''
    let spawnError: string | undefined
    const stderrStream = child.stderr
    if (stderrStream !== null) {
      stderrStream.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8').slice(0, 8192) })
      // A failed spawn also errors its stream objects; the child's error already carries the cause.
      stderrStream.on('error', () => undefined)
    }
    child.on('error', (error: NodeJS.ErrnoException) => { stderr += `\n${error.message}`; spawnError = error.code ?? error.message })
    const exited = new Promise<NodeJS.Signals | null>(resolve => { child.on('exit', (_code, signal) => resolve(signal)) })
    const deadline = Date.now() + (this.target.connectTimeoutMs ?? DEFAULT_TIMEOUT_MS)
    while (true) {
      if (spawnError !== undefined) {
        throw new RemoteError('TUNNEL_FAILED', `ssh ${this.destination}: forwarding could not start (${spawnError})`, { stderr: stderr.trim() })
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new RemoteError('TUNNEL_FAILED', `ssh ${this.destination}: forwarding exited`, { stderr: stderr.trim() })
      }
      if (await portIsOpen(localPort)) break
      if (Date.now() > deadline) {
        child.kill('SIGKILL')
        await exited
        throw new RemoteError('TUNNEL_FAILED', `ssh ${this.destination}: forwarding did not start`, { stderr: stderr.trim() })
      }
      await sleep(100)
    }
    return {
      localPort,
      localBaseUrl: `http://127.0.0.1:${localPort}`,
      close: async () => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
        await exited
      },
    }
  }
}

/** Reserve a free local port on 127.0.0.1 and release it for the tunnel. */
export async function freeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const listener = createServer()
    listener.once('error', reject)
    listener.listen(0, '127.0.0.1', () => {
      const address = listener.address()
      const port = typeof address === 'object' && address !== null ? address.port : undefined
      listener.close(() => (port === undefined ? reject(new Error('no local port')) : resolve(port)))
    })
  })
}

async function portIsOpen(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = createConnection({ port, host: '127.0.0.1' })
    socket.once('connect', () => { socket.destroy(); resolve(true) })
    socket.once('error', () => resolve(false))
    socket.setTimeout(500, () => { socket.destroy(); resolve(false) })
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, ms) })
}
