/**
 * Local process execution used by every SSH invocation.
 */
import { execFile, spawn } from 'node:child_process'

/** Options of one command. */
export interface RunOptions {
  /** Bytes written to the child's standard input; omitted closes it empty. */
  stdin?: Uint8Array | string | undefined
  /** Deadline in milliseconds; the child is killed when it passes. */
  timeoutMs?: number | undefined
  /** Largest `stdout` or `stderr` retained, in bytes; default 1 MiB. */
  maxBytes?: number | undefined
  /** Environment replacing the inherited one; omitted inherits. */
  env?: NodeJS.ProcessEnv | undefined
}

/** Outcome of one command. */
export interface RunResult {
  /** Exit code, or null when the child was killed. */
  code: number | null
  stdout: string
  stderr: string
  /** Whether the deadline killed the child. */
  timedOut: boolean
}

/** Runs one argv and returns its outcome. */
export type CommandRunner = (argv: readonly string[], options?: RunOptions) => Promise<RunResult>

/** Kill a child and, on Windows, its process tree. */
function killTree(child: ReturnType<typeof spawn>): void {
  if (process.platform === 'win32' && child.pid !== undefined) {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => undefined)
    return
  }
  child.kill('SIGKILL')
}

/** Default runner: spawns locally, pipes the three standard streams. */
export const localRunner: CommandRunner = async (argv, options = {}) => {
  const [file, ...args] = argv
  if (file === undefined) throw new Error('argv needs an executable')
  const maxBytes = options.maxBytes ?? 1024 * 1024
  return new Promise<RunResult>((resolve, reject) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(file, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: options.env,
        windowsHide: true,
        shell: false,
      })
    } catch (error) {
      // Some spawn failures, such as EPERM, throw synchronously instead of emitting `error`.
      reject(error)
      return
    }
    const { stdout: stdoutStream, stderr: stderrStream, stdin: stdinStream } = child
    if (stdoutStream === null || stderrStream === null || stdinStream === null) {
      // Unreachable with piped stdio; the spawn failed before the streams existed.
      child.kill('SIGKILL')
      reject(new Error(`spawn ${file}: no standard streams`))
      return
    }
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let size = 0
    let timedOut = false
    const collect = (target: Buffer[], chunk: Buffer) => {
      const remaining = maxBytes - size
      if (remaining <= 0) return
      const kept = chunk.subarray(0, remaining)
      target.push(kept)
      size += kept.length
    }
    stdoutStream.on('data', (chunk: Buffer) => collect(stdout, chunk))
    stderrStream.on('data', (chunk: Buffer) => collect(stderr, chunk))
    child.on('error', reject)
    child.on('close', (code, signal) => {
      if (signal === 'SIGKILL' && timedOut) {
        resolve({ code: null, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8'), timedOut: true })
        return
      }
      resolve({ code, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8'), timedOut })
    })
    const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => {
      timedOut = true
      killTree(child)
    }, options.timeoutMs)
    child.on('close', () => { if (timer !== undefined) clearTimeout(timer) })
    const stdin = options.stdin
    if (stdin === undefined) {
      stdinStream.end()
    } else {
      stdinStream.end(stdin)
    }
  })
}
