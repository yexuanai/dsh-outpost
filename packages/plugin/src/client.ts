/**
 * The outpost plugin's browser half: registers its settings page into the
 * Plugins page while the Host serves the `outpost` row, and drives the
 * `outpost` Remote namespace for probe, setup, connect and stop.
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
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { OutpostProgressFrame } from 'dsh-outpost-plugin/types'
import { OutpostCard, type OutpostCardFace } from './client/OutpostCard.tsx'
import type { OutpostConnectionView } from './client/view.ts'
import { en, zh, type OutpostLocaleKey } from './client/locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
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
export const inject = ['slots', 'locale', 'configForms', 'remote', 'remote.outpost']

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
 * Mount the outpost settings page while the Host serves its row.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'dsh-outpost: dictionaries')
  const { remote } = ctx
  const form = ctx.configForms.get(ROW)
  const face: OutpostCardFace = {
    outpost: remote.outpost,
    addHost(host) {
      return unwrapRemote(remote.outpost.list()).then(hosts =>
        form.mutate([{ op: 'set', path: ['hosts', String(hosts.length)], value: host }]))
    },
    setup(id, onProgress, signal) {
      const name = `outpost setup ${id}`
      const stream = remote.$stream<OutpostProgressFrame | OutpostConnectedFrame>({
        name,
        open: (signal: AbortSignal) => remote.outpost.setup({ id }, signal),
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
  ctx.effect(() => ctx.configForms.whileServed([ROW], () => ctx.slots.inject('plugins.item', () => ctx.slots.register({
    name: 'plugins.item',
    id: 'outpost',
    order: 50,
    label: () => t('title'),
    locale: NS,
    inject: () => face,
  }, OutpostCard))), 'dsh-outpost: page')
}
