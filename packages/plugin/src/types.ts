/**
 * Wire types of the outpost Remote namespace. This file contains only types.
 */
import type { ProbeReport, SetupPhase } from 'dsh-outpost-core'

/** One remote host as declared in the plugin configuration. */
export interface OutpostHostConfig {
  readonly id: string
  readonly host: string
  readonly user?: string | undefined
  readonly port?: number | undefined
  readonly identityFile?: string | undefined
  readonly configFile?: string | undefined
  readonly knownHostsFile?: string | undefined
  readonly hostKeys?: readonly string[] | undefined
  readonly acceptUnknownHost?: boolean | undefined
  readonly nodePath?: string | undefined
  readonly version?: string | undefined
  readonly env?: Readonly<Record<string, string>> | undefined
}

/** A host as listed to clients; secrets are never included. */
export interface OutpostHostSummary {
  readonly id: string
  readonly host: string
  readonly user: string
  readonly configured: boolean
  readonly running: boolean
  readonly dshVersion?: string | undefined
}

/** Request naming one configured host. */
export interface OutpostHostRequest {
  readonly id: string
}

/** Probe outcome for one host. */
export interface OutpostProbeValue {
  readonly report: ProbeReport
}

/** Progress of a setup or connection. */
export interface OutpostProgressFrame {
  readonly kind: 'progress'
  readonly phase: SetupPhase
  readonly message: string
  readonly report?: ProbeReport | undefined
}

/** A running remote dsh, with the local forwarding when one is open. */
export interface OutpostConnection {
  readonly pid: number
  readonly port: number
  readonly url: string
  readonly localUrl?: string | undefined
}

/** Frames of `setup`: progress, then the connection. */
export type OutpostSetupFrame = OutpostProgressFrame | { readonly kind: 'connected'; readonly connection: OutpostConnection }

/** `connect` result. */
export interface OutpostConnectValue {
  readonly connection: OutpostConnection
}

/** `status` result. */
export interface OutpostStatusValue {
  readonly report: ProbeReport
  readonly running: boolean
  readonly connection?: OutpostConnection | undefined
}

/** `stop` result. */
export interface OutpostStopValue {
  readonly stopped: boolean
}
