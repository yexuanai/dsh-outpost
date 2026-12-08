/** Stable error codes of dsh-outpost. */
export type RemoteErrorCode =
  | 'SSH_FAILED'
  | 'HOST_KEY_UNTRUSTED'
  | 'UNSUPPORTED_PLATFORM'
  | 'NODE_NOT_FOUND'
  | 'NODE_UNSUPPORTED'
  | 'DSH_VERSION_BLOCKED'
  | 'INSTALL_FAILED'
  | 'START_FAILED'
  | 'START_TIMEOUT'
  | 'TUNNEL_FAILED'
  | 'PROBE_INVALID'
  | 'INVALID_ARGUMENT'

/** Error with a machine-readable code; `detail` carries structured facts. */
export class RemoteError extends Error {
  /** Error code. */
  readonly code: RemoteErrorCode
  /** Structured facts about the failure, such as the fingerprints to verify. */
  readonly detail: Readonly<Record<string, unknown>> | undefined

  constructor(code: RemoteErrorCode, message: string, detail?: Record<string, unknown>, options?: ErrorOptions) {
    super(message, options)
    this.name = 'RemoteError'
    this.code = code
    this.detail = detail
  }
}

/** Throw `INVALID_ARGUMENT` when `condition` is false. */
export function assertArgument(condition: boolean, message: string): asserts condition {
  if (!condition) throw new RemoteError('INVALID_ARGUMENT', message)
}
