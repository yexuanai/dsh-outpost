/**
 * Host service that provisions and connects remote dsh runtimes over SSH.
 * Remote methods run on the Host machine; every SSH call goes through the
 * optional `outpostTransport` service when one is provided, else the local
 * process runner.
 * @module dsh-outpost-plugin
 */
import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import {
  RemoteError as OutpostCoreError,
  RemoteSetup,
  SshClient,
  type CommandRunner,
  type Connection,
  type ProbeReport,
  type SshTarget,
  type SetupProgress,
  type TunnelSpawner,
} from 'dsh-outpost-core'
import type {
  OutpostConnectValue,
  OutpostConnection,
  OutpostHostConfig,
  OutpostHostRequest,
  OutpostHostSummary,
  OutpostProbeValue,
  OutpostSetupFrame,
  OutpostStatusValue,
  OutpostStopValue,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Remote dsh provisioning and connection service. */
    outpost: Outpost
    /** Optional command runner for every SSH invocation; absent means the local process runner. */
    outpostTransport?: CommandRunner
    /** Optional starter for the port-forwarding process; absent means spawning `ssh`. */
    outpostTunnelSpawner?: TunnelSpawner
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The SSH, probe, install, start or forwarding step failed; `code` is the core error code. */
    'outpost/failed': { readonly code: string; readonly stderr?: string; readonly fingerprints?: readonly string[]; readonly hint?: string }
  }
}

/** Default dsh version installed when a host names none; matches the version the CLI installs. */
export const DEFAULT_VERSION = '0.2.3-alpha.4'

/** One host as its schema declares it; optional fields may be absent or null. */
/** A host as the schema reads it: every field optional and nullable, arrays mutable. */
export interface HostInput {
  id?: string | null
  host?: string | null
  user?: string | null
  port?: number | null
  identityFile?: string | null
  configFile?: string | null
  knownHostsFile?: string | null
  hostKeys?: string[] | null
  acceptUnknownHost?: boolean | null
  nodePath?: string | null
  version?: string | null
  env?: Record<string, string> | null
}

/** A host as the schema resolves it: every field present, possibly null. */
export type HostResolved = Required<HostInput>

/** Plugin configuration. */
export interface Config {
  /** Remote hosts the service can provision and connect; the schema resolves it to a volatile reference. */
  hosts: HostInput[]
  /** Connection and command deadline in milliseconds, for every host. */
  connectTimeoutMs?: number
}

/** Configuration with schemastery defaults resolved. */
interface ResolvedConfig {
  hosts: Volatile<HostResolved[]>
  connectTimeoutMs: number
}

function hostSchema() {
  return z.object({
    // The runtime name and the run directory derive from the id; keep it to path-safe characters.
    id: z.string().pattern(/^[A-Za-z0-9._-]+$/).required(),
    host: z.string().required(),
    user: z.string(),
    port: z.natural(),
    identityFile: z.string(),
    configFile: z.string(),
    knownHostsFile: z.string(),
    hostKeys: z.array(z.string()).default([]),
    acceptUnknownHost: z.boolean().default(false),
    nodePath: z.string(),
    version: z.string().default(DEFAULT_VERSION),
    env: z.dict(z.string()).default({}),
  })
}

/** Host service backing the `ctx.remote.outpost` namespace. */
export class Outpost extends TypertRemoteService {
  static inject = ['typert']

  // schemastery parameterizes one type for both the input and the resolved output; a volatile
  // object array differs between them (raw array in, Volatile out), so the input type is declared.
  static Config = z.object({
    // Volatile: the settings service edits only volatile fields, so hosts can be added from the page.
    hosts: z.array(hostSchema()).default([]).volatile(),
    connectTimeoutMs: z.natural().min(1000).default(30_000),
  }) as unknown as z<Config>

  private readonly config: ResolvedConfig
  private readonly context: Context
  /** Set on disposal so a setup finishing afterwards closes its tunnel. */
  private disposed = false
  /** Open local forwardings by host id; the service closes them on dispose. */
  private readonly tunnels = new Map<string, Connection>()

  constructor(ctx: Context, config: Config) {
    super(ctx, 'outpost', { namespace: 'outpost' })
    this.context = ctx
    // schemastery resolved the defaults and the volatile reference; the cast records that resolution.
    this.config = config as unknown as ResolvedConfig
    ctx.effect(() => () => {
      // A setup still running after disposal closes its tunnel instead of remembering it.
      this.disposed = true
      for (const connection of this.tunnels.values()) void connection.close?.()
      this.tunnels.clear()
    })
  }

  /** The configured hosts, without secrets. */
  @Remote
  async list(): Promise<OutpostHostSummary[]> {
    return this.config.hosts.get().map(host => ({
      id: host.id ?? '',
      host: host.host ?? '',
      user: host.user ?? '',
      configured: true,
      running: host.id !== null && this.tunnels.has(host.id),
    }))
  }

  /** Read the host's platform, Node and dsh facts without changing anything. */
  @Remote
  async probe(request: OutpostHostRequest, signal: AbortSignal): Promise<OutpostProbeValue> {
    signal.throwIfAborted()
    const host = this.host(request.id)
    try {
      const status = await new RemoteSetup(this.clientFor(host)).status({ name: host.id })
      return { report: status.report }
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /** Provision the host and connect; streams every phase, then the connection. */
  @Remote({ mode: 'stream' })
  async *setup(request: OutpostHostRequest, signal: AbortSignal): AsyncIterable<OutpostSetupFrame> {
    const host = this.host(request.id)
    const queue: OutpostSetupFrame[] = []
    let notify: (() => void) | undefined
    const setup = new RemoteSetup(this.clientFor(host), (progress: SetupProgress) => {
      queue.push({ kind: 'progress', phase: progress.phase, message: progress.message, ...(progress.report === undefined ? {} : { report: progress.report }) })
      notify?.()
      notify = undefined
    })
    const run = setup.setup({
      version: host.version ?? DEFAULT_VERSION,
      ...(host.nodePath === undefined ? {} : { nodePath: host.nodePath }),
      env: { ...(host.env ?? {}) },
      name: host.id,
    }).then(connection => ({ ok: true as const, connection }), (error: unknown) => ({ ok: false as const, error }))
    let settled: Awaited<typeof run> | undefined
    void run.then(result => { settled = result; notify?.() })
    while (true) {
      signal.throwIfAborted()
      const frame = queue.shift()
      if (frame !== undefined) {
        yield frame
        continue
      }
      if (settled !== undefined) break
      await new Promise<void>(resolve => { notify = resolve })
    }
    const result = settled
    if (result === undefined) throw new Error('outpost: setup settled without a result')
    // The gateway stops reading on abort without stopping `run`; a tunnel opened after the
    // caller left, or after disposal, is closed instead of remembered.
    if (signal.aborted || this.disposed) {
      if (result.ok) await result.connection.close?.()
      signal.throwIfAborted()
      throw new RemoteError('outpost/failed', 'outpost service was disposed during setup', { code: 'CANCELLED' })
    }
    if (!result.ok) throw toRemoteError(result.error)
    this.rememberTunnel(host.id, result.connection)
    yield { kind: 'connected', connection: connectionValue(result.connection) }
  }

  /** Reuse the open forwarding when one exists, so links already handed out keep working. */
  @Remote
  async connect(request: OutpostHostRequest, signal: AbortSignal): Promise<OutpostConnectValue> {
    signal.throwIfAborted()
    const host = this.host(request.id)
    const open = this.tunnels.get(host.id)
    if (open !== undefined) return { connection: connectionValue(open) }
    try {
      const connection = await new RemoteSetup(this.clientFor(host)).connect({ env: { ...(host.env ?? {}) }, name: host.id })
      this.rememberTunnel(host.id, connection)
      return { connection: connectionValue(connection) }
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /** Report what the host has and whether its runtime runs. */
  @Remote
  async status(request: OutpostHostRequest, signal: AbortSignal): Promise<OutpostStatusValue> {
    signal.throwIfAborted()
    const host = this.host(request.id)
    try {
      const status = await new RemoteSetup(this.clientFor(host)).status({ name: host.id })
      const open = this.tunnels.get(host.id)
      return {
        report: status.report,
        running: status.running,
        ...(open === undefined ? {} : { connection: connectionValue(open) }),
      }
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /** Stop the remote runtime and close its local forwarding. */
  @Remote
  async stop(request: OutpostHostRequest, signal: AbortSignal): Promise<OutpostStopValue> {
    signal.throwIfAborted()
    const host = this.host(request.id)
    try {
      // A forwarding that fails to close must not keep the remote runtime running.
      await this.closeTunnel(host.id).catch(error => this.ctx.logger.warn(error))
      return { stopped: await new RemoteSetup(this.clientFor(host)).stop({ name: host.id }) }
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  private host(id: string): OutpostHostConfig {
    const matches = this.config.hosts.get().filter(candidate => candidate.id === id)
    const entry = matches[0]
    if (matches.length > 1) {
      throw new RemoteError('outpost/failed', `outpost host id ${JSON.stringify(id)} is configured ${matches.length} times`, { code: 'DUPLICATE_HOST' })
    }
    const id_ = entry?.id
    const host_ = entry?.host
    if (entry === undefined || id_ === null || id_ === undefined || host_ === null || host_ === undefined) {
      throw new RemoteError('outpost/failed', `no outpost host named ${JSON.stringify(id)}`, { code: 'UNKNOWN_HOST' })
    }
    const { user, identityFile, configFile, knownHostsFile, nodePath } = { user: text(entry.user), identityFile: text(entry.identityFile), configFile: text(entry.configFile), knownHostsFile: text(entry.knownHostsFile), nodePath: text(entry.nodePath) }
    return {
      id: id_,
      host: host_,
      ...(user === undefined ? {} : { user }),
      ...(identityFile === undefined ? {} : { identityFile }),
      ...(configFile === undefined ? {} : { configFile }),
      ...(knownHostsFile === undefined ? {} : { knownHostsFile }),
      ...(nodePath === undefined ? {} : { nodePath }),
      ...(entry.port === null || entry.port === undefined ? {} : { port: entry.port }),
      hostKeys: [...(entry.hostKeys ?? [])],
      acceptUnknownHost: entry.acceptUnknownHost === true,
      // An empty string is a valid schema value and would bypass the default; treat it as unset.
      version: text(entry.version)?.trim() === '' || text(entry.version) === undefined ? DEFAULT_VERSION : text(entry.version)!.trim(),
      env: { ...(entry.env ?? {}) },
    }
  }

  private clientFor(host: OutpostHostConfig): SshClient {
    const target: SshTarget = {
      host: host.host,
      ...(host.user === undefined ? {} : { user: host.user }),
      ...(host.port === undefined ? {} : { port: host.port }),
      ...(host.identityFile === undefined ? {} : { identityFile: host.identityFile }),
      ...(host.configFile === undefined ? {} : { configFile: host.configFile }),
      ...(host.knownHostsFile === undefined ? {} : { knownHostsFile: host.knownHostsFile }),
      ...(host.hostKeys === undefined ? {} : { hostKeys: [...host.hostKeys] }),
      ...(host.acceptUnknownHost === undefined ? {} : { acceptUnknownHost: host.acceptUnknownHost }),
      connectTimeoutMs: this.config.connectTimeoutMs,
    }
    const transport = this.context.get('outpostTransport')
    const spawner = this.context.get('outpostTunnelSpawner')
    return spawner === undefined
      ? new SshClient(target, transport)
      : new SshClient(target, transport, spawner)
  }

  private rememberTunnel(id: string, connection: Connection): void {
    const previous = this.tunnels.get(id)
    if (previous !== undefined && previous !== connection) void previous.close?.()
    this.tunnels.set(id, connection)
  }

  private async closeTunnel(id: string): Promise<void> {
    const open = this.tunnels.get(id)
    this.tunnels.delete(id)
    await open?.close?.()
  }
}

/** A schema string that may be absent or null. */
function text(value: string | null | undefined): string | undefined {
  return value === null ? undefined : value
}

/** Drop the close handle and report the endpoint; `localUrl` exists only with a forwarding. */
function connectionValue(connection: Connection): OutpostConnection {
  return {
    pid: connection.pid,
    port: connection.port,
    url: connection.url,
    ...(connection.localUrl === undefined ? {} : { localUrl: connection.localUrl }),
  }
}

/** Map a core failure to the Remote vocabulary; other errors pass through. */
export function toRemoteError(error: unknown): Error {
  if (error instanceof OutpostCoreError) {
    const detail = error.detail ?? {}
    return new RemoteError('outpost/failed', error.message, {
      code: error.code,
      ...(typeof detail.stderr === 'string' ? { stderr: detail.stderr } : {}),
      ...(Array.isArray(detail.fingerprints) ? { fingerprints: detail.fingerprints as string[] } : {}),
      ...(typeof detail.hint === 'string' ? { hint: detail.hint } : {}),
    })
  }
  return error instanceof Error ? error : new Error(String(error))
}

export default Outpost
