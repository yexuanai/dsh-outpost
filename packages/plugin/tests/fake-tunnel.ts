/**
 * A forwarding process stand-in for tests: listens on the local port named in
 * the `-L` argument so the client sees the tunnel come up, and closes it on kill.
 */
import { EventEmitter } from 'node:events'
import { createServer } from 'node:net'
import type { ChildProcess } from 'node:child_process'

/** Build a spawner whose forwarding listens locally; `spawns` counts starts. */
export function fakeTunnelSpawner(): { spawner: (argv: readonly string[]) => ChildProcess; spawns: () => number } {
  let count = 0
  const spawner = (argv: readonly string[]) => {
    count++
    const index = argv.indexOf('-L')
    const localPort = Number((argv[index + 1] ?? '').split(':')[1])
    const server = createServer(socket => { socket.on('error', () => undefined); socket.pipe(socket) })
    void server.listen(localPort, '127.0.0.1')
    const child = new EventEmitter() as unknown as ChildProcess
    Object.assign(child, {
      pid: 4321,
      exitCode: null,
      signalCode: null,
      stderr: Object.assign(new EventEmitter(), { destroy: () => undefined }),
      kill: () => { child.exitCode = 0; server.close(() => child.emit('exit', 0, null)); return true },
    })
    return child
  }
  return { spawner, spawns: () => count }
}
