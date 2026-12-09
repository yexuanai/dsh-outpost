/**
 * The setup state machine: connect, trust, probe, install, start, tunnel.
 *
 * Every phase reports progress before it runs, so a caller can render a
 * wizard; a failure throws a {@link RemoteError} naming the phase's facts.
 */
import { RemoteError } from './errors.ts'
import { installExecutable, installWithNpm, remoteDshPath, remotePrefix } from './install.ts'
import { DSH_NODE_RANGE, probeHost, SUPPORTED_PLATFORMS } from './probe.ts'
import type { SshClient, Tunnel } from './ssh.ts'
import { parseEndpoint, readRuntime, remotePaths, safeName, startRemote, stopRemote, type RemotePaths } from './supervisor.ts'
import type { Connection, ProbeReport, RemoteEndpoint, SetupOptions, SetupProgress, SetupPhase } from './types.ts'

/** Options shared by `setup` and `connect`. */
export interface ConnectOptions {
  /** Environment of the remote dsh process; `connect` passes it only when it must start dsh. */
  env?: Record<string, string> | undefined
  /** Remote Harness home; defaults to `~/.dsh-outpost/home`. */
  dshHome?: string | undefined
  /** Remote port; `0` lets dsh pick one. */
  remotePort?: number | undefined
  /** Open a local port forwarding. Default true. */
  tunnel?: boolean | undefined
  /** Run directory name; defaults to the SSH host. */
  name?: string | undefined
}

/** Orchestrates one remote host. */
export class RemoteSetup {
  readonly ssh: SshClient
  private readonly onProgress: (progress: SetupProgress) => void

  constructor(ssh: SshClient, onProgress: (progress: SetupProgress) => void = () => undefined) {
    this.ssh = ssh
    this.onProgress = onProgress
  }

  private progress(phase: SetupPhase, message: string, report?: ProbeReport | undefined): void {
    this.onProgress({ phase, message, ...(report === undefined ? {} : { report }) })
  }

  /** Paths of the named runtime once the home directory is known. */
  pathsFor(home: string, options: ConnectOptions): RemotePaths {
    const name = safeName(options.name ?? this.ssh.target.host)
    return remotePaths(home, name, options.dshHome)
  }

  /** Trust the host key, then check that SSH accepts commands there. */
  async connectTransport(): Promise<void> {
    // Trust comes first: strict host-key checking refuses the first authenticated
    // command until the key is recorded, and scanning needs no authentication.
    this.progress('trust', 'verifying the host key')
    const keys = await this.ssh.establishTrust()
    if (keys.length > 0) this.progress('trust', `trusted ${keys.length} new host key(s)`)
    this.progress('connect', `connecting to ${this.ssh.destination}`)
    const probe = await this.ssh.run('true')
    if (probe.code !== 0 || probe.timedOut) {
      throw new RemoteError('SSH_FAILED', `cannot run commands on ${this.ssh.destination}`, {
        stderr: probe.stderr.trim(),
        hint: 'BatchMode needs key-based authentication; check your SSH configuration and agent, and pass --identity for a key with a non-default file name',
      })
    }
  }

  /**
   * Provision the host and return a connection.
   *
   * Installs dsh when the host lacks it or has an older version, starts the
   * runtime unless it already runs, and optionally opens a local tunnel.
   */
  async setup(options: SetupOptions & ConnectOptions): Promise<Connection> {
    await this.connectTransport()
    this.progress('probe', 'checking the host for Node and dsh')
    const report = await probeHost(this.ssh, options.version, options.nodePath)
    this.progress('probe', describeProbe(report), report)
    if (!SUPPORTED_PLATFORMS.has(report.platform)) {
      throw new RemoteError('UNSUPPORTED_PLATFORM', `"${report.platform}" is not a supported remote endpoint`, { platform: report.platform })
    }
    if (report.action === 'blocked') {
      throw new RemoteError('DSH_VERSION_BLOCKED', report.blockedReason ?? 'the host cannot run the requested version', { report })
    }
    let dshPath = report.dshPath
    if (report.action === 'install' || report.action === 'upgrade') {
      const method = options.method ?? (report.nodeSatisfies ? 'npm' : 'executable')
      this.progress('install', `installing dsh ${options.version} with ${method}`)
      const installOptions = {
        version: options.version,
        method,
        registry: options.registry,
        npmPath: options.nodePath === undefined ? report.npmPath : undefined,
        nodePath: options.nodePath,
        executablePath: options.executablePath,
      }
      if (method === 'npm') {
        if (!report.nodeSatisfies) {
          throw new RemoteError('NODE_UNSUPPORTED', `the host's Node ${report.nodeVersion ?? 'is missing'} does not satisfy ${DSH_NODE_RANGE}`, { report })
        }
        dshPath = await installWithNpm(this.ssh, installOptions, report.home)
      } else {
        if (options.executablePath === undefined) {
          throw new RemoteError('INVALID_ARGUMENT', 'the host has no supported Node; pass executablePath with a self-contained dsh build', { report })
        }
        dshPath = await installExecutable(this.ssh, { ...installOptions, home: report.home })
      }
    } else if (dshPath === undefined) {
      dshPath = remoteDshPath(report.home)
    }
    const paths = this.pathsFor(report.home, options)
    const endpoint = await this.ensureRunning(paths, dshPath, options)
    return this.finish(paths, endpoint, options)
  }

  /** Connect to a provisioned host: start the runtime only when needed. */
  async connect(options: ConnectOptions = {}): Promise<Connection> {
    await this.connectTransport()
    this.progress('probe', 'checking the host for dsh')
    const report = await probeHost(this.ssh, '')
    const dshPath = report.dshPath ?? remoteDshPath(report.home)
    const paths = this.pathsFor(report.home, options)
    const endpoint = await this.ensureRunning(paths, dshPath, options)
    return this.finish(paths, endpoint, options)
  }

  /** Status of the named runtime without changing anything. */
  async status(options: ConnectOptions = {}): Promise<{ report: ProbeReport; running: boolean; endpoint?: RemoteEndpoint }> {
    await this.connectTransport()
    const report = await probeHost(this.ssh, '')
    const paths = this.pathsFor(report.home, options)
    const endpoint = await readRuntime(this.ssh, paths)
    return { report, running: endpoint !== undefined, ...(endpoint === undefined ? {} : { endpoint }) }
  }

  /** Stop the named runtime. */
  async stop(options: ConnectOptions = {}): Promise<boolean> {
    await this.connectTransport()
    const report = await probeHost(this.ssh, '')
    return stopRemote(this.ssh, this.pathsFor(report.home, options))
  }

  private async ensureRunning(paths: RemotePaths, dshPath: string, options: ConnectOptions): Promise<RemoteEndpoint> {
    const existing = await readRuntime(this.ssh, paths)
    if (existing !== undefined) {
      this.progress('ready', `dsh already runs on the host (pid ${existing.pid}, port ${existing.port})`)
      return existing
    }
    this.progress('configure', `using Harness home ${paths.dshHome}`)
    const envCount = Object.keys(options.env ?? {}).length
    if (envCount > 0) this.progress('configure', `passing ${envCount} environment variable(s) to the remote dsh`)
    this.progress('start', 'starting dsh on the host')
    const endpoint = await startRemote(this.ssh, {
      paths,
      dshPath,
      env: options.env ?? {},
      port: options.remotePort ?? 0,
      profile: 'web',
    })
    this.progress('start', `dsh listens on 127.0.0.1:${endpoint.port} (pid ${endpoint.pid})`)
    return endpoint
  }

  private async finish(_paths: RemotePaths, endpoint: RemoteEndpoint, options: ConnectOptions): Promise<Connection> {
    if (options.tunnel === false) {
      this.progress('ready', 'tunnel disabled; open the launch URL from the host')
      return { ...endpoint }
    }
    this.progress('tunnel', `forwarding remote port ${endpoint.port}`)
    const tunnel = await this.openTunnel(endpoint.port)
    this.progress('ready', `connected: ${tunnel.localBaseUrl}`)
    return { ...endpoint, localPort: tunnel.localPort, localUrl: localUrlFor(tunnel, endpoint.url), close: () => tunnel.close() }
  }

  private async openTunnel(remotePort: number): Promise<Tunnel> {
    try {
      return await this.ssh.openTunnel(remotePort)
    } catch (error) {
      if (error instanceof RemoteError) throw error
      throw new RemoteError('TUNNEL_FAILED', 'the local port forwarding failed', undefined, { cause: error })
    }
  }
}

/** Rebuild the launch URL against the local forwarding, keeping its token. */
export function localUrlFor(tunnel: { localBaseUrl: string }, launchUrl: string): string {
  const parsed = new URL(launchUrl)
  return `${tunnel.localBaseUrl}${parsed.pathname}${parsed.search}`
}

/** One-line probe summary for progress output. */
export function describeProbe(report: ProbeReport): string {
  const node = report.nodeVersion === undefined ? 'no Node' : `Node ${report.nodeVersion}${report.nodeSatisfies ? '' : ' (unsupported)'}`
  const dsh = report.dshVersion === undefined ? 'no dsh' : `dsh ${report.dshVersion}`
  return `${report.platform}/${report.arch}, ${node}, ${dsh}`
}

/** Re-exported for callers building their own flows. */
export { installExecutable, installWithNpm, parseEndpoint, remotePrefix, remotePaths, safeName }
