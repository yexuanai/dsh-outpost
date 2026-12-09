/**
 * The outpost settings page: every configured host with its runtime status,
 * a streamed setup, connect and stop, and the local link to open the remote dsh.
 */
import { useCallback, useEffect, useState } from 'react'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {} from 'dsh-outpost-plugin/remote'
import type { OutpostConnectValue, OutpostHostSummary, OutpostProbeValue, OutpostProgressFrame, OutpostStatusValue, OutpostStopValue } from 'dsh-outpost-plugin/types'
import { Button, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { OutpostLocaleKey } from './locales.ts'
import type { NewHost, OutpostConnectionView } from './view.ts'
import { AddHostForm } from './AddHostForm.tsx'

/** The outpost Remote namespace as the generated client exposes it. */
export interface OutpostRemote {
  list(): Promise<RemoteResult<OutpostHostSummary[]>>
  probe(request: { id: string }, signal?: AbortSignal): Promise<RemoteResult<OutpostProbeValue>>
  connect(request: { id: string }, signal?: AbortSignal): Promise<RemoteResult<OutpostConnectValue>>
  status(request: { id: string }, signal?: AbortSignal): Promise<RemoteResult<OutpostStatusValue>>
  stop(request: { id: string }, signal?: AbortSignal): Promise<RemoteResult<OutpostStopValue>>
  /** The streamed setup; its handle is a one-shot async iterable of frames. */
  setup(request: { id: string }, signal?: AbortSignal): AsyncIterable<OutpostProgressFrame | { readonly kind: 'connected'; readonly connection: OutpostConnectionView }>
}

/** Whether the Remote namespace is mounted, and why not when its mount failed. */
export interface OutpostMountState {
  readonly outpost: OutpostRemote | undefined
  readonly unavailable: string | undefined
}

/** The registration-side face: the mount snapshot and the two page actions. */
export interface OutpostCardFace {
  hooks: { outpostMount: HostObservable<OutpostMountState> }
  /** Opens the streamed setup; resolves with the final connection. */
  setup(id: string, onProgress: (frame: OutpostProgressFrame) => void, signal: AbortSignal): Promise<OutpostConnectionView>
  /** Appends a host to the plugin configuration; resolves to whether the Host accepted it. */
  addHost(host: NewHost): Promise<boolean>
}

/** What the page renders. */
/** The mount snapshot the page reads through the hook the renderer synthesizes. */
export type OutpostMountHook = ReturnType<InjectFace<OutpostCardFace>['useOutpostMount']>

export type OutpostCardProps = PropsRuntime<'plugins.item'> & PropsLocale<'outpost'> & InjectFace<OutpostCardFace>

/** Unwrap a Remote result, throwing its failure so the row shows the message. */
function unwrap<T>(result: RemoteResult<T>): T {
  if (result.ok) return result.value
  throw result.error
}

function messageOf(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure)
}

/** Setup phases in execution order, for the progress list. */
const PHASE_LABEL: Record<OutpostProgressFrame['phase'], OutpostLocaleKey> = {
  trust: 'phase.trust', connect: 'phase.connect', probe: 'phase.probe', install: 'phase.install',
  configure: 'phase.configure', start: 'phase.start', tunnel: 'phase.tunnel', ready: 'phase.ready',
}

/** One host row with its actions; a failed action shows its message. */
export function HostRow(props: OutpostCardProps & { host: OutpostHostSummary; onChanged: () => void }) {
  const { t, setup, host, onChanged } = props
  const outpost = props.useOutpostMount(snapshot => snapshot.outpost)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [phases, setPhases] = useState<readonly OutpostLocaleKey[]>([])
  const [report, setReport] = useState<string | undefined>(undefined)
  const [link, setLink] = useState<string | undefined>(undefined)
  const [copied, setCopied] = useState(false)
  // The controller of the running action; the effect cleanup aborts it on unmount.
  const controller = useState(() => ({ current: undefined as AbortController | undefined }))[0]

  useEffect(() => () => { controller.current?.abort() }, [controller])

  const run = useCallback(async (work: (signal: AbortSignal, outpost: OutpostRemote) => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    const current = new AbortController()
    controller.current = current
    try {
      if (outpost === undefined) throw new Error('outpost: Remote namespace is not mounted')
      await work(current.signal, outpost)
    } catch (failure) {
      if (!current.signal.aborted) setError(messageOf(failure))
    } finally {
      if (controller.current === current) controller.current = undefined
      if (!current.signal.aborted) {
        setBusy(false)
        onChanged()
      }
    }
  }, [controller, onChanged, outpost, props])

  const onProbe = (): void => {
    void run(async (signal, remote) => {
      const { report } = unwrap(await remote.probe({ id: host.id }, signal))
      setReport(`${report.platform}/${report.arch} · ${report.nodeVersion ?? 'no Node'} · dsh ${report.dshVersion ?? '—'}`)
    })
  }

  const onSetup = (): void => {
    void run(async signal => {
      setPhases(['phase.trust'])
      const connection = await setup(host.id, (frame: OutpostProgressFrame) => {
        setPhases(previous => (previous.includes(PHASE_LABEL[frame.phase]) ? previous : [...previous, PHASE_LABEL[frame.phase]]))
      }, signal)
      setLink(connection.localUrl ?? connection.url)
    })
  }

  const onConnect = (): void => {
    void run(async (signal, remote) => {
      const { connection } = unwrap(await remote.connect({ id: host.id }, signal))
      setLink(connection.localUrl ?? connection.url)
    })
  }

  const onStop = (): void => {
    void run(async (signal, remote) => {
      unwrap(await remote.stop({ id: host.id }, signal))
      setLink(undefined)
    })
  }

  const onCopy = (): void => {
    if (link === undefined) return
    void navigator.clipboard?.writeText(link)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div style={{ display: 'grid', gap: 8, padding: '8px 0', borderBottom: '1px solid var(--line, #ddd)' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong>{host.id}</strong>
        <span style={{ opacity: 0.7 }}>{host.user ? `${host.user}@` : ''}{host.host}</span>
        <Tag tone={host.running ? 'success' : 'outline'}>{host.running ? t('running') : t('stopped')}</Tag>
        {busy ? <Tag tone="info">{t('working')}</Tag> : null}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <Button size="sm" variant="outline" disabled={busy} onClick={onProbe}>{t('probe')}</Button>
        <Button size="sm" variant="primary" disabled={busy} onClick={onSetup}>{t('setup')}</Button>
        <Button size="sm" variant="outline" disabled={busy || host.running} onClick={onConnect}>{t('connect')}</Button>
        <Button size="sm" variant="ghost" disabled={busy || !host.running} onClick={onStop}>{t('stop')}</Button>
      </div>
      {phases.length > 0 ? (
        <ol style={{ margin: 0, paddingLeft: 18, opacity: phases.length === Object.keys(PHASE_LABEL).length ? 0.7 : 1 }}>
          {phases.map(phase => <li key={phase}>{t(phase)}</li>)}
        </ol>
      ) : null}
      {report !== undefined ? <div style={{ fontSize: 12, opacity: 0.8 }}>{t('report')}: {report}</div> : null}
      {link !== undefined ? (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <Input readOnly value={link} style={{ flex: '1 1 240px' }} />
          <Button size="sm" variant="outline" onClick={() => window.open(link, '_blank', 'noopener')}>{t('open')}</Button>
          <Button size="sm" variant="ghost" onClick={onCopy}>{copied ? t('copied') : t('copy')}</Button>
        </div>
      ) : null}
      {error !== undefined ? <div role="alert" style={{ color: 'var(--danger, #b91c1c)' }}>{t('failed')}: {error}</div> : null}
    </div>
  )
}

/** Render the outpost page: its one-liner, the mount state, or the host list with actions. */
export function OutpostCard(props: OutpostCardProps) {
  const { t, addHost } = props
  const mount = props.useOutpostMount(snapshot => snapshot)
  const outpost = mount.outpost
  const [hosts, setHosts] = useState<OutpostHostSummary[]>([])
  const [error, setError] = useState<string | undefined>(undefined)
  const refresh = useCallback(() => {
    if (outpost === undefined) return
    const controller = new AbortController()
    const fail = (failure: unknown): void => { if (!controller.signal.aborted) setError(messageOf(failure)) }
    void outpost.list().then(result => { if (result.ok) setHosts(result.value); else fail(result.error) }, fail)
    return () => controller.abort()
  }, [outpost])
  useEffect(() => refresh(), [refresh])
  if (props.view === 'summary') return t('description')
  if (outpost === undefined) {
    return (
      <section style={{ display: 'grid', gap: 8 }}>
        <strong>{t('title')}</strong>
        {mount.unavailable !== undefined
          ? <div role="alert" style={{ color: 'var(--danger, #b91c1c)' }}>{t('mountFailed')}: {mount.unavailable}</div>
          : <p style={{ opacity: 0.7 }}>{t('mounting')}</p>}
      </section>
    )
  }
  return (
    <section style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong>{t('title')}</strong>
        <Button size="sm" variant="ghost" onClick={refresh}>{t('refresh')}</Button>
      </div>
      {hosts.length === 0 ? <p style={{ opacity: 0.7 }}>{t('noHosts')}</p> : null}
      {hosts.map(host => <HostRow key={host.id} {...props} host={host} onChanged={refresh} />)}
      <AddHostForm t={t} addHost={addHost} />
      {error !== undefined ? <div role="alert" style={{ color: 'var(--danger, #b91c1c)' }}>{t('failed')}: {error}</div> : null}
    </section>
  )
}
