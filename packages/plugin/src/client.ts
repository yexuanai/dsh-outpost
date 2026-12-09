/**
 * The outpost plugin's browser half: mounts its Remote contribution, registers
 * its settings page into the Plugins page, and drives the `outpost` Remote
 * namespace for probe, setup, connect and stop.
 */
// Type-only: the ctx.slots Context merge and the slot renderer's hooks contract.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the ctx.remote Context merge.
import type {} from '@deepseek-ai/dsh-api-gateway/client'
// Type-only: the ctx.remote.outpost namespace the generated Remote client declares.
import type {} from 'dsh-outpost-plugin/remote'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
// The generated Remote contribution; the client bundle carries it because the
// module system serves only a package's /client entry.
import TYPERT_REMOTE from '../lib/typert.remote-client.js'
import { OutpostCard, type OutpostCardFace, type OutpostMountState, type OutpostRemote } from './client/OutpostCard.tsx'
import type { OutpostConnectionView } from './client/view.ts'
import { en, zh } from './client/locales.ts'

/** Dictionary namespace owned by this plugin. */
export const NS = 'outpost'
/** Profile entry id of the Host row this page belongs to. */
const ROW = 'outpost'

/** Required services (cordis fiber inject). */
export const inject = ['slots', 'locale', 'configForms', 'remote', 'typert']

/**
 * Mount the outpost Remote namespace and its settings page.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'dsh-outpost: dictionaries')
  const namespace = (): OutpostRemote | undefined =>
    (ctx.get as (name: string) => OutpostRemote | undefined)('remote.outpost')
  // The mount settles after the page renders; the page subscribes to this store.
  const mountStore = createSnapshotStore<OutpostMountState>({ outpost: namespace(), unavailable: undefined }, { flush: 'sync' })
  const publish = (next: OutpostMountState): void => { mountStore.set(next) }
  ctx.effect(() => ctx.remote.$mount(TYPERT_REMOTE).then(unmount => {
    publish({ outpost: namespace(), unavailable: undefined })
    return unmount
  }, (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error('dsh-outpost: Remote namespace mount failed', error)
    publish({ outpost: undefined, unavailable: message })
    return () => undefined
  }), 'dsh-outpost: remote namespace')
  const face: Pick<OutpostCardFace, 'addHost' | 'setup'> = {
    addHost(host) {
      // The form owns fencing, serialization and the recovery read after a conflict.
      const form = ctx.configForms.get<{ hosts: unknown[] }>(ROW)
      const snapshot = form.getSnapshot()
      if (snapshot.status !== 'ready' || !snapshot.writable || snapshot.value === undefined) {
        return Promise.reject(new Error('outpost: the Host does not accept configuration writes'))
      }
      return form.mutate([{ op: 'set', path: ['hosts', String(snapshot.value.hosts.length)], value: host }])
    },
    setup(id, onProgress, signal) {
      // A stream method's handle is itself a one-shot async iterable; `$stream` is for
      // endless logical streams and treats a natural end as a carrier failure.
      return (async () => {
        const remote_ = namespace()
        if (remote_ === undefined) throw new Error('outpost: Remote namespace is not mounted')
        let connection: OutpostConnectionView | undefined
        for await (const frame of remote_.setup({ id }, signal)) {
          if (frame.kind === 'connected') connection = frame.connection
          else onProgress(frame)
        }
        if (connection === undefined) throw new Error(`outpost setup ${id} ended without a connection`)
        return connection
      })()
    },
  }
  ctx.effect(() => ctx.slots.inject('plugins.item', () => ctx.slots.register({
    name: 'plugins.item',
    id: 'outpost',
    order: 50,
    label: () => t('title'),
    locale: NS,
    inject: () => ({ hooks: { outpostMount: mountStore }, setup: face.setup, addHost: face.addHost }),
  }, OutpostCard)), 'dsh-outpost: page')
}
