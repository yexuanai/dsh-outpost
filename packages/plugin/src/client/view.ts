/** The outpost page's view of a running remote dsh. */
export interface OutpostConnectionView {
  readonly pid: number
  readonly port: number
  readonly url: string
  readonly localUrl?: string | undefined
}
