/**
 * Start, inspect and stop the dsh web runtime on the remote host.
 *
 * The runtime runs under `nohup` so it survives the SSH session that started
 * it; its PID, log and launch URL live in one run directory per name.
 */
import { RemoteError } from './errors.ts'
import { remoteScript, shq } from './posix.ts'
import type { SshClient } from './ssh.ts'
import type { RemoteEndpoint } from './types.ts'

/** Seconds the start script waits for dsh to print its launch URL. */
const START_TIMEOUT_SECONDS = 90

/** Remote directories of one named runtime. */
export interface RemotePaths {
  /** Harness home passed as `DSH_HOME`. */
  dshHome: string
  /** Directory holding the log, PID and runtime files. */
  runDir: string
  logFile: string
  pidFile: string
  runtimeFile: string
}

/** Build the remote paths under the SSH user's home. */
export function remotePaths(home: string, name: string, dshHome?: string | undefined): RemotePaths {
  const base = `${home.replace(/\/$/, '')}/.dsh-outpost`
  const runDir = `${base}/run/${safeName(name)}`
  return {
    dshHome: dshHome ?? `${base}/home`,
    runDir,
    logFile: `${runDir}/web.log`,
    pidFile: `${runDir}/pid`,
    runtimeFile: `${runDir}/runtime.json`,
  }
}

/** Reduce a name to path-safe characters. */
export function safeName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '')
  if (cleaned === '') throw new RemoteError('INVALID_ARGUMENT', 'runtime name has no usable characters')
  return cleaned
}

/** Parse the launch URL dsh prints into an endpoint. */
export function parseEndpoint(pid: number, url: string): RemoteEndpoint {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch (error) {
    throw new RemoteError('START_FAILED', `dsh printed an unreadable launch URL: ${url}`, undefined, { cause: error })
  }
  return { pid, port: Number(parsed.port), url, token: parsed.searchParams.get('token') ?? '' }
}

/** Read the recorded runtime; undefined when none is running. */
export async function readRuntime(ssh: SshClient, paths: RemotePaths): Promise<RemoteEndpoint | undefined> {
  const script = remoteScript(`
if [ ! -f ${shq(paths.pidFile)} ] || [ ! -f ${shq(paths.runtimeFile)} ]; then echo none; exit 0; fi
if ! kill -0 "$(cat ${shq(paths.pidFile)})" 2>/dev/null; then echo stale; exit 0; fi
cat ${shq(paths.runtimeFile)}
`)
  const stdout = (await ssh.runChecked(script)).trim()
  if (stdout === 'none' || stdout === 'stale') return undefined
  const record = JSON.parse(stdout) as { pid?: unknown; url?: unknown }
  if (typeof record.pid !== 'number' || typeof record.url !== 'string') {
    throw new RemoteError('PROBE_INVALID', 'runtime record is malformed', { stdout })
  }
  return parseEndpoint(record.pid, record.url)
}

/** Options of a start. */
export interface StartOptions {
  paths: RemotePaths
  /** Remote dsh executable. */
  dshPath: string
  /** Environment of the dsh process. */
  env: Record<string, string>
  /** Port dsh binds on the host; `0` lets dsh pick a free one. */
  port: number
  /** Profile to boot; the `web` profile serves the Web UI. */
  profile: string
}

/**
 * Start dsh unless the named runtime already runs, and wait until it prints
 * its launch URL.
 */
export async function startRemote(ssh: SshClient, options: StartOptions): Promise<RemoteEndpoint> {
  const { paths } = options
  const exports = Object.entries({ DSH_HOME: paths.dshHome, ...options.env })
    .map(([key, value]) => `export ${key}=${shq(value)}`)
    .join('\n')
  const args = [`--profile ${shq(options.profile)}`, '--no-open', '--host 127.0.0.1', `--port ${options.port}`].join(' ')
  const prefix = `${options.dshPath.replace(/\/bin\/[^/]+$/, '')}`
  const script = remoteScript(`
mkdir -p ${shq(paths.runDir)} ${shq(paths.dshHome)}
if [ -f ${shq(paths.pidFile)} ] && kill -0 "$(cat ${shq(paths.pidFile)})" 2>/dev/null; then cat ${shq(paths.runtimeFile)}; exit 0; fi
rm -f ${shq(paths.runtimeFile)}
if [ -f ${shq(`${prefix}/env.sh`)} ]; then . ${shq(`${prefix}/env.sh`)}; fi
${exports}
nohup ${shq(options.dshPath)} ${args} >${shq(paths.logFile)} 2>&1 </dev/null &
echo $! > ${shq(paths.pidFile)}
i=0
URL=""
while [ "$i" -lt ${START_TIMEOUT_SECONDS} ]; do
  if ! kill -0 "$(cat ${shq(paths.pidFile)})" 2>/dev/null; then echo "dsh exited before printing its URL" >&2; cat ${shq(paths.logFile)} >&2; exit 4; fi
  URL=$(grep -m1 -o 'http://127\\.0\\.0\\.1:[0-9]*/[^[:space:]]*' ${shq(paths.logFile)} || true)
  if [ -n "$URL" ]; then break; fi
  sleep 1
  i=$((i + 1))
done
if [ -z "$URL" ]; then echo "dsh did not print its URL within ${START_TIMEOUT_SECONDS}s" >&2; cat ${shq(paths.logFile)} >&2; exit 5; fi
printf '{"pid":%s,"url":"%s"}\\n' "$(cat ${shq(paths.pidFile)})" "$URL" > ${shq(paths.runtimeFile)}
cat ${shq(paths.runtimeFile)}
`)
  const result = await ssh.run(script, { timeoutMs: (START_TIMEOUT_SECONDS + 15) * 1000 })
  if (result.code !== 0) {
    throw new RemoteError(result.code === 5 ? 'START_TIMEOUT' : 'START_FAILED', 'dsh did not start on the host', {
      stderr: result.stderr.trim(),
      log: result.stderr.trim(),
    })
  }
  const record = JSON.parse(result.stdout.trim()) as { pid?: unknown; url?: unknown }
  if (typeof record.pid !== 'number' || typeof record.url !== 'string') {
    throw new RemoteError('START_FAILED', 'start script returned a malformed record', { stdout: result.stdout })
  }
  return parseEndpoint(record.pid, record.url)
}

/** Stop the named runtime; returns whether a process was stopped. */
export async function stopRemote(ssh: SshClient, paths: RemotePaths): Promise<boolean> {
  const script = remoteScript(`
if [ ! -f ${shq(paths.pidFile)} ]; then echo none; exit 0; fi
PID=$(cat ${shq(paths.pidFile)})
if ! kill -0 "$PID" 2>/dev/null; then rm -f ${shq(paths.pidFile)} ${shq(paths.runtimeFile)}; echo stale; exit 0; fi
kill "$PID" 2>/dev/null || true
i=0
while kill -0 "$PID" 2>/dev/null && [ "$i" -lt 20 ]; do sleep 0.5; i=$((i + 1)); done
if kill -0 "$PID" 2>/dev/null; then kill -9 "$PID" 2>/dev/null || true; fi
rm -f ${shq(paths.pidFile)} ${shq(paths.runtimeFile)}
echo stopped
`)
  const stdout = (await ssh.runChecked(script)).trim()
  return stdout === 'stopped'
}

/** Tail the runtime's log for diagnostics. */
export async function readLog(ssh: SshClient, paths: RemotePaths, lines = 40): Promise<string> {
  const result = await ssh.run(`tail -n ${lines} ${shq(paths.logFile)} 2>/dev/null || true`)
  return result.stdout
}
