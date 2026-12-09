/**
 * Command-line interface of `dsh-outpost`.
 *
 * Progress goes to standard error; the final result is one JSON line on
 * standard output so scripts can consume it.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { RemoteError, SUPPORTED_PLATFORMS, RemoteSetup, SshClient, type ConnectOptions, type InstallMethod, type SshTarget, type SetupOptions } from 'dsh-outpost-core'

/** dsh version installed when the caller does not choose one. */
export const DEFAULT_DSH_VERSION = '0.2.3-alpha.4'

type Command = 'setup' | 'connect' | 'status' | 'stop' | 'doctor' | 'help'

interface ParsedArgs {
  command: Command
  host: string | undefined
  target: SshTarget
  setup: SetupOptions
  connect: ConnectOptions
  open: boolean
}

const USAGE = `dsh-outpost — connect to a DeepSeek Harness (dsh) running on a remote host

Usage:
  dsh-outpost setup <host> [options]    probe the host, install dsh when missing, start it, connect
  dsh-outpost connect <host> [options] start the installed dsh when needed and connect
  dsh-outpost status <host> [options]  report what the host has and whether dsh runs
  dsh-outpost stop <host> [options]    stop the dsh runtime on the host
  dsh-outpost doctor                   check the local OpenSSH tools

SSH options:
  --user <name>            --port <n>            --identity <file>
  --ssh-config <file>      --known-hosts <file>  --host-key <SHA256:...>  (repeatable)
  --accept-new-host        trust an unknown host after recording its key
  --timeout <ms>           connection and command deadline (default 30000)

Setup options:
  --version <dsh version>  version to install (default ${DEFAULT_DSH_VERSION})
  --method npm|executable  how to install (default: npm when the host has Node)
  --executable <file>      self-contained dsh build to upload for the executable method
  --registry <url>         npm registry (default https://registry.npmjs.org)
  --node <path>            remote Node executable to use instead of the one on PATH

Runtime options:
  --env KEY=VALUE          environment variable for the remote dsh (repeatable)
  --dsh-home <dir>         remote Harness home (default ~/.dsh-outpost/home)
  --remote-port <n>        remote port; 0 lets dsh pick one
  --name <name>            runtime name (default: the host)
  --no-tunnel              do not forward a local port; print the remote URL
  --open                   open the local URL in the default browser
`

/**
 * Parse the command line.
 * @param argv - arguments after the program name.
 * @returns the resolved command and options.
 */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const [command, ...rest] = argv
  const target: SshTarget = { host: '' }
  const env: Record<string, string> = {}
  const setup: SetupOptions = { version: DEFAULT_DSH_VERSION }
  const connect: ConnectOptions = {}
  const hostKeys: string[] = []
  let open = false
  let host: string | undefined
  const takeValue = (index: number, flag: string): [string, number] => {
    const value = rest[index + 1]
    if (value === undefined || value.startsWith('--')) throw new RemoteError('INVALID_ARGUMENT', `${flag} needs a value`)
    return [value, index + 2]
  }
  let index = 0
  while (index < rest.length) {
    const arg = rest[index]!
    let next = index + 1
    if (arg.startsWith('--')) {
      const [name, inline] = splitFlag(arg)
      const value = (flag: string): string => {
        if (inline !== undefined) return inline
        const [taken, after] = takeValue(index, flag)
        next = after
        return taken
      }
      switch (name) {
        case '--user': target.user = value(arg); break
        case '--port': target.port = requirePort(value(arg)); break
        case '--identity': target.identityFile = value(arg); break
        case '--ssh-config': target.configFile = value(arg); break
        case '--known-hosts': target.knownHostsFile = value(arg); break
        case '--host-key': hostKeys.push(value(arg)); break
        case '--timeout': target.connectTimeoutMs = requirePositive(value(arg), arg); break
        case '--accept-new-host': target.acceptUnknownHost = true; break
        case '--version': setup.version = value(arg); break
        case '--method': setup.method = requireMethod(value(arg)); break
        case '--executable': setup.executablePath = value(arg); break
        case '--registry': setup.registry = value(arg); break
        case '--node': setup.nodePath = value(arg); break
        case '--dsh-home': connect.dshHome = value(arg); break
        case '--remote-port': connect.remotePort = requirePort(value(arg)); break
        case '--name': connect.name = value(arg); break
        case '--no-tunnel': connect.tunnel = false; break
        case '--open': open = true; break
        case '--env': {
          const pair = value(arg)
          const eq = pair.indexOf('=')
          if (eq <= 0) throw new RemoteError('INVALID_ARGUMENT', `--env expects KEY=VALUE, got ${pair}`)
          env[pair.slice(0, eq)] = pair.slice(eq + 1)
          break
        }
        default: throw new RemoteError('INVALID_ARGUMENT', `unknown option ${arg}`)
      }
    } else if (host === undefined) {
      host = arg
    } else {
      throw new RemoteError('INVALID_ARGUMENT', `unexpected argument ${arg}`)
    }
    index = next
  }
  if (hostKeys.length > 0) target.hostKeys = hostKeys
  setup.env = env
  connect.env = env
  const resolved = (command ?? 'help') as Command
  const valid: readonly Command[] = ['setup', 'connect', 'status', 'stop', 'doctor', 'help']
  if (!valid.includes(resolved)) throw new RemoteError('INVALID_ARGUMENT', `unknown command ${command}`)
  if (resolved !== 'doctor' && resolved !== 'help') {
    if (host === undefined) throw new RemoteError('INVALID_ARGUMENT', `${resolved} needs a host`)
    target.host = host
    connect.name = connect.name ?? host
  }
  return { command: resolved, host, target, setup, connect, open }
}

function splitFlag(arg: string): [string, string | undefined] {
  const eq = arg.indexOf('=')
  return eq === -1 ? [arg, undefined] : [arg.slice(0, eq), arg.slice(eq + 1)]
}

function requirePort(value: string): number {
  const port = Number(value)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RemoteError('INVALID_ARGUMENT', `invalid port ${value}`)
  return port
}

function requirePositive(value: string, flag: string): number {
  const number = Number(value)
  if (!Number.isInteger(number) || number <= 0) throw new RemoteError('INVALID_ARGUMENT', `${flag} needs a positive number`)
  return number
}

function requireMethod(value: string): InstallMethod {
  if (value !== 'npm' && value !== 'executable') throw new RemoteError('INVALID_ARGUMENT', `--method must be npm or executable, got ${value}`)
  return value
}

/** Run the CLI; returns the process exit code. */
export async function main(argv: readonly string[], io: Io = { out: line => console.log(line), err: line => console.error(line) }): Promise<number> {
  try {
    return await run(argv, io)
  } catch (error) {
    io.err(renderError(error))
    return 1
  }
}

/** Output channels, injectable for tests. */
export interface Io {
  out(line: string): void
  err(line: string): void
}

async function run(argv: readonly string[], io: Io): Promise<number> {
  const args = parseArgs(argv)
  switch (args.command) {
    case 'help':
      io.out(USAGE)
      return 0
    case 'doctor':
      return doctor(io)
  }
  const client = new SshClient(args.target)
  const setup = new RemoteSetup(client, progress => io.err(`[${progress.phase}] ${progress.message}`))
  if (args.command === 'stop') {
    const stopped = await setup.stop(args.connect)
    io.out(JSON.stringify({ stopped }))
    return 0
  }
  if (args.command === 'status') {
    const status = await setup.status(args.connect)
    io.out(JSON.stringify(status, undefined, 2))
    return 0
  }
  const connection = args.command === 'setup' ? await setup.setup({ ...args.setup, ...args.connect }) : await setup.connect(args.connect)
  io.out(JSON.stringify(connection, undefined, 2))
  if (args.open && connection.localUrl !== undefined) await openBrowser(connection.localUrl, io)
  const close = connection.close
  if (close !== undefined) await holdTunnel({ close, ...(connection.localUrl === undefined ? {} : { localUrl: connection.localUrl }) }, io)
  return 0
}

/**
 * Keep the process alive while the forwarding is in use, so the browser keeps
 * its connection; Ctrl+C closes the forwarding and exits.
 */
async function holdTunnel(connection: { close: () => Promise<void>; localUrl?: string | undefined }, io: Io): Promise<void> {
  io.err(`[ready] forwarding stays open until you press Ctrl+C${connection.localUrl === undefined ? '' : ` — open ${connection.localUrl}`}`)
  await new Promise<void>(resolve => {
    const stop = (): void => { io.err('\n[ready] closing the forwarding'); resolve() }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  })
  await connection.close()
}

/** Check that the local OpenSSH tools answer. */
async function doctor(io: Io): Promise<number> {
  let ok = true
  for (const tool of ['ssh -V', 'ssh-keygen -h', 'ssh-keyscan -h']) {
    const [file, ...args] = tool.split(' ')
    try {
      await promisify(execFile)(file!, args, { timeout: 5000 })
      io.err(`[doctor] ${file}: ok`)
    } catch (error) {
      const failure = error as NodeJS.ErrnoException
      // `ssh -V` and the usage flags exit non-zero by design; anything else is a missing or broken tool.
      const code = String(failure.code)
      if (code !== '1' && code !== '255') {
        ok = false
        io.err(`[doctor] ${file}: cannot run (${failure.code})`)
      } else {
        io.err(`[doctor] ${file}: ok`)
      }
    }
  }
  io.err(`[doctor] supported remote platforms: ${[...SUPPORTED_PLATFORMS].join(', ')}`)
  io.out(JSON.stringify({ ok }))
  return ok ? 0 : 1
}

/** Open a URL with the platform's default handler. */
async function openBrowser(url: string, io: Io): Promise<void> {
  const [file, args] = process.platform === 'win32'
    ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  try {
    await promisify(execFile)(file!, args, { timeout: 5000 })
  } catch (error) {
    io.err(`[ready] could not open the browser (${(error as Error).message}); open ${url} yourself`)
  }
}

/** Human-readable failure text. */
export function renderError(error: unknown): string {
  if (!(error instanceof RemoteError)) return `error: ${error instanceof Error ? error.message : String(error)}`
  const lines = [`error [${error.code}]: ${error.message}`]
  const detail = error.detail ?? {}
  if (typeof detail.hint === 'string') lines.push(`hint: ${detail.hint}`)
  if (typeof detail.stderr === 'string' && detail.stderr !== '') lines.push(`remote output:\n${detail.stderr}`)
  if (Array.isArray(detail.fingerprints)) lines.push(`fingerprints:\n${detail.fingerprints.map((f: string) => `  ${f}`).join('\n')}`)
  return lines.join('\n')
}

/** Whether a local file exists; used by the executable method callers. */
export function fileExists(path: string): boolean {
  return existsSync(path)
}
