/** The outpost page's view of a running remote dsh. */
export interface OutpostConnectionView {
  readonly pid: number
  readonly port: number
  readonly url: string
  readonly localUrl?: string | undefined
}

/** A host as the add form collects it. */
export interface NewHost {
  readonly id: string
  readonly host: string
  readonly user?: string | undefined
  readonly identityFile?: string | undefined
  /** Remote Node executable to use instead of the one on PATH. */
  readonly nodePath?: string | undefined
  readonly acceptUnknownHost: boolean
}
