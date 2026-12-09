/**
 * The outpost plugin's browser half: mounts its Remote contribution, then
 * registers its settings page into the Plugins page while the Host serves the
 * `outpost` row, driving the `outpost` Remote namespace for probe, setup,
 * connect and stop.
 */
// Type-only: the ctx.locale Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the ctx.configForms Context merge.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: the Plugins page's SlotMap merge (the 'plugins.item' entry).
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the ctx.remote Context merge and the stream carrier.
import type {} from '@deepseek-ai/dsh-api-gateway/client'
// Type-only: the ctx.remote.outpost namespace the generated Remote client declares.
import type {} from 'dsh-outpost-plugin/remote'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { RemoteResult, RemoteStreamHandle } from '@deepseek-ai/dsh-typert-protocol'
import type { OutpostProgressFrame } from 'dsh-outpost-plugin/types'
// The generated Remote contribution; the client bundle carries it because the
// module system serves only a package's /client entry.
import TYPERT_REMOTE from '../lib/typert.remote-client.js'
import { OutpostCard, type OutpostCardFace } from './client/OutpostCard.tsx'
import type { OutpostConnectionView } from './client/view.ts'
import { en, zh, type OutpostLocaleKey } from './client/locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Outpost settings page copy. */
    outpost: OutpostLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'outpost'
/** Profile entry id of the Host row this page belongs to. */
const ROW = 'outpost'

/** Required services (cordis fiber inject). */
export const inject = ['slots', 'locale', 'configForms', 'remote', 'typert']

/** The last frame of `setup`: the running remote dsh. */
export interface OutpostConnectedFrame {
  readonly kind: 'connected'
  readonly connection: OutpostConnectionView
}

/** Unwrap a Remote result, rejecting with its failure. */
function unwrapRemote<T>(result: Promise<RemoteResult<T>>): Promise<T> {
  return result.then(value => {
    if (value.ok) return value.value
    throw value.error
  })
}

/**
 * Mount the outpost Remote namespace and its settings page.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'dsh-outpost: dictionaries')
  ctx.effect(() => ctx.remote.$mount(TYPERT_REMOTE), 'dsh-outpost: remote namespace')
  const { remote } = ctx
  const remoteNamespace = (): OutpostCardFace['outpost'] => {
    // The namespace exists once the mount below settles; ctx.get reads a service
    // without an inject declaration, which would otherwise gate activation on it.
    const namespace = (ctx.get as (name: string) => OutpostCardFace['outpost'] | undefined)('remote.outpost')
    if (namespace === undefined) throw new Error('outpost: Remote namespace is not mounted')
    return namespace
  }
  const face: OutpostCardFace = {
    get outpost() {
      return remoteNamespace()
    },
    addHost(host) {
      const form = ctx.configForms.get(ROW)
      return unwrapRemote(remoteNamespace().list()).then(hosts =>
        form.mutate([{ op: 'set', path: ['hosts', String(hosts.length)], value: host }]))
    },
    setup(id, onProgress, signal) {
      const name = `outpost setup ${id}`
      const stream = remote.$stream<OutpostProgressFrame | OutpostConnectedFrame>({
        name,
        open: (signal: AbortSignal) => (remoteNamespace() as unknown as { setup(request: { id: string }, signal: AbortSignal): RemoteStreamHandle<OutpostProgressFrame | OutpostConnectedFrame, never> }).setup({ id }, signal),
        ended: (accepted: boolean) => new Error(accepted ? `${name} ended before the connection frame` : `${name} ended before its first frame`),
      })
      return (async () => {
        let connection: OutpostConnectionView | undefined
        for await (const item of stream) {
          if (item.value.kind === 'connected') connection = item.value.connection
          else onProgress(item.value)
          item.accept()
        }
        if (connection === undefined) throw new Error(`${name} ended without a connection`)
        return connection
      })()
    },
  }
  ctx.effect(() => (async () => {
    const unmount = await ctx.remote.$mount(TYPERT_REMOTE)
    const unregister = ctx.slots.inject('plugins.item', () => ctx.slots.register({
      name: 'plugins.item',
      id: 'outpost',
      order: 50,
      label: () => t('title'),
      locale: NS,
      inject: () => face,
    }, OutpostCard))
    return () => { unregister(); return unmount() }
  })(), 'dsh-outpost: remote namespace and page')
}
