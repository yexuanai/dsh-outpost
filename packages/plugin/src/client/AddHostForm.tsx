/** The add-host form: identity, destination and the trust choice. */
import { useState } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { NewHost } from './view.ts'

/** Props of the add-host form: locale copy and the configuration write. */
export interface AddHostFormProps extends PropsLocale<'outpost'> {
  /** Appends a host to the plugin configuration; resolves to whether the Host accepted it. */
  addHost(host: NewHost): Promise<boolean>
}

/** Collect one new host and append it to the plugin configuration. */
export function AddHostForm({ t, addHost }: AddHostFormProps) {
  const [id, setId] = useState('')
  const [host, setHost] = useState('')
  const [user, setUser] = useState('')
  const [identityFile, setIdentityFile] = useState('')
  const [nodePath, setNodePath] = useState('')
  const [acceptUnknownHost, setAcceptUnknownHost] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const onSubmit = (): void => {
    if (id.trim() === '' || host.trim() === '') return
    void addHost({
      id: id.trim(),
      host: host.trim(),
      ...(user.trim() === '' ? {} : { user: user.trim() }),
      ...(identityFile.trim() === '' ? {} : { identityFile: identityFile.trim() }),
      ...(nodePath.trim() === '' ? {} : { nodePath: nodePath.trim() }),
      acceptUnknownHost,
    }).then(accepted => {
      if (!accepted) {
        setError(t('rejected'))
        return
      }
      setId('')
      setHost('')
      setUser('')
      setIdentityFile('')
      setNodePath('')
      setAcceptUnknownHost(false)
      setError(undefined)
    }, (failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)))
  }
  return (
    <div style={{ display: 'grid', gap: 6, padding: '8px 0' }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <Input placeholder={t('hostId')} value={id} onChange={event => setId(event.target.value)} />
        <Input placeholder={t('host')} value={host} onChange={event => setHost(event.target.value)} />
        <Input placeholder={t('user')} value={user} onChange={event => setUser(event.target.value)} />
        <Input placeholder={t('identityFile')} value={identityFile} onChange={event => setIdentityFile(event.target.value)} />
        <Input placeholder={t('nodePath')} value={nodePath} onChange={event => setNodePath(event.target.value)} />
      </div>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 }}>
        <input type="checkbox" checked={acceptUnknownHost} onChange={event => setAcceptUnknownHost(event.target.checked)} />
        {t('acceptUnknownHost')}
      </label>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <Button size="sm" variant="primary" disabled={id.trim() === '' || host.trim() === ''} onClick={onSubmit}>{t('addHost')}</Button>
        {error !== undefined ? <span role="alert" style={{ color: 'var(--danger, #b91c1c)', fontSize: 12 }}>{error}</span> : null}
      </div>
    </div>
  )
}
