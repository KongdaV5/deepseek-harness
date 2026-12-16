/** View-only runtime controls inside the canonical Models footer. */
import { useCallback, type ChangeEvent, type FocusEvent, type MouseEvent, useEffect, useState, type SubmitEvent } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RuntimeSettingsModel } from './model.ts'
import type { CopyKey } from './locales.ts'
import css from './cards.module.css'
/** Slot-bound observable read face and explicit interaction commands. */
export interface RuntimeCardsInjected {
  hooks: { runtime: RuntimeSettingsModel }
  model: RuntimeSettingsModel
  t(key: CopyKey): string
}
/** Render observed status without inferring healthy state from configured intent.
 * @param props - Renderer-bound observable hook, copy, and explicit controls.
 * @returns Local runtime controls.
 */
export function RuntimeCards({ useRuntime, model, t }: InjectFace<RuntimeCardsInjected>) {
  const state = useRuntime(value => value)
  const [draft, setDraft] = useState({ id: '', name: '', modelId: '', modality: 'text' as 'text' | 'image' })
  const [touched, setTouched] = useState({ id: false, name: false, modelId: false })
  const [isAdding, setIsAdding] = useState(false)
  const [profileError, setProfileError] = useState<string>()
  const [profileAdded, setProfileAdded] = useState(false)
  const local = state.local
  useEffect(() => { void model.refresh() }, [model])
  const refresh = useCallback(() => { void model.refresh() }, [model])
  const control = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    const { name, value } = event.currentTarget
    if (name === 'stop') void model.run(model.operations.stop)
    else if (name === 'start' || name === 'restart') void model.run(() => model.operations[name](value))
  }, [model])
  const blur = useCallback((event: FocusEvent<HTMLInputElement>) => {
    const key = event.currentTarget.name
    setTouched(current => ({ ...current, [key]: true }))
  }, [])
  const change = useCallback((event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = event.currentTarget
    setProfileError(undefined)
    setProfileAdded(false)
    setDraft(current => ({ ...current, [name]: value }))
  }, [])
  const id = draft.id.trim()
  const name = draft.name.trim()
  const modelId = draft.modelId.trim()
  const idIsValid = /^[a-z0-9][a-z0-9_-]{0,63}$/u.test(id)
  const idIsDuplicate = local?.profiles.some(profile => profile.id === id) ?? false
  const nameIsValid = name.length > 0 && name.length <= 120
  const pathIsValid = modelId.startsWith('/')
  const idHasError = touched.id && (!idIsValid || idIsDuplicate)
  const nameHasError = touched.name && !nameIsValid
  const pathHasError = touched.modelId && !pathIsValid
  const submitProfile = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setTouched({ id: true, name: true, modelId: true })
    if (!idIsValid || !nameIsValid || !pathIsValid) return
    if (local?.profiles.some(profile => profile.id === id)) return
    void model.run(async () => {
      setIsAdding(true)
      setProfileError(undefined)
      setProfileAdded(false)
      try {
        await model.operations.addProfile({ id, name, modality: draft.modality, modelId })
        setDraft({ id: '', name: '', modelId: '', modality: 'text' })
        setTouched({ id: false, name: false, modelId: false })
        setProfileAdded(true)
      } catch (error: unknown) {
        setProfileError(error instanceof Error ? error.message : String(error))
      } finally {
        setIsAdding(false)
      }
    })
  }
  const localState = local === undefined
    ? state.loading ? 'checking' : 'unavailable'
    : !local.enabled ? 'disabled'
      : !local.available ? 'unavailable'
        : local.state === 'running' ? 'ready'
          : local.state === 'error' ? 'runtimeError'
            : local.state
  return <section className={css.section} aria-label={t('title')}>
    <h3>{t('title')}</h3>
    {state.error === undefined ? null : <p role="alert">{state.error}</p>}
    <fieldset className={css.card} disabled={state.loading || state.local?.enabled !== true}><legend>{t('local')}</legend>
      <p className={css.hint}>{t('localHint')}</p>
      <p role="status"><strong>{t('localRuntime')}</strong> · {t(localState)}</p>
      {local?.endpoint === undefined ? null : <p className={css.endpoint}>{t('endpoint')}: <code>{local.endpoint}</code></p>}
      {state.local?.error === undefined ? null : <p role="alert">{state.local.error}</p>}
      <ul className={css.profiles} aria-label={t('profiles')}>
        {local?.profiles.map((profile) => {
          const isCurrent = local.profile === profile.id
          const isRunning = isCurrent && local.state === 'running'
          const profileState = !profile.available ? 'unavailable'
            : isCurrent ? !local.enabled ? 'disabled'
              : !local.available ? 'unavailable'
                : local.state === 'running' ? 'running'
                  : local.state === 'error' ? 'runtimeError' : local.state
              : 'stopped'
          const canManage = local.enabled && profile.available && profile.manageable
          return <li key={profile.id} className={css.profile} data-state={profileState}>
            <div className={css.profileInfo}>
              <strong className={css.profileName}>{profile.name}</strong>
              <div className={css.badges}>
                <span className={css.badge}>{t(profile.modality)}</span>
                {isCurrent && <span className={css.badge} data-kind="current">{t('current')}</span>}
                <span className={css.badge} data-state={profileState}>{t(profileState)}</span>
              </div>
              {!profile.available && <span className={css.profileError}>{profile.unavailableReason ?? t('unavailable')}</span>}
            </div>
            <div className={css.actions}>
              {isRunning && local.canStop && profile.manageable
                ? <>
                  <Button aria-label={`${t('restart')} ${profile.name}`} disabled={!canManage}
                    name="restart" value={profile.id} onClick={control}>{t('restart')}</Button>
                  <Button aria-label={`${t('stop')} ${profile.name}`} disabled={!canManage}
                    name="stop" value={profile.id} onClick={control}>{t('stop')}</Button>
                </>
                : <Button aria-label={`${t('start')} ${profile.name}`} disabled={!canManage}
                  name="start" value={profile.id} onClick={control}>{t('start')}</Button>}
            </div>
          </li>
        })}
      </ul>
      <form className={css.addForm} onSubmit={submitProfile} aria-busy={isAdding}>
        <h4>{t('addModel')}</h4>
        <p className={css.hint}>{t('addModelHint')}</p>
        {profileError === undefined ? null : <p className={css.fieldError} role="alert">{profileError}</p>}
        {profileAdded && <p role="status">{t('modelAdded')}</p>}
        <label className={css.addField}>{t('profileId')}
          <Input autoComplete="off" required maxLength={64} value={draft.id} aria-invalid={idHasError}
            aria-describedby={idHasError ? 'custom-local-profile-id-error' : undefined}
            name="id" onBlur={blur} onChange={change} />
          {idHasError && <span className={css.fieldError} id="custom-local-profile-id-error">
            {t(idIsDuplicate ? 'duplicateProfileId' : 'invalidProfileId')}
          </span>}
        </label>
        <label className={css.addField}>{t('modelName')}
          <Input autoComplete="off" required maxLength={120} value={draft.name} aria-invalid={nameHasError}
            aria-describedby={nameHasError ? 'custom-local-profile-name-error' : undefined}
            name="name" onBlur={blur} onChange={change} />
          {nameHasError && <span className={css.fieldError} id="custom-local-profile-name-error">{t('invalidModelName')}</span>}
        </label>
        <label className={`${css.addField} ${css.pathField}`}>{t('modelPath')}
          <Input autoComplete="off" required spellCheck={false} placeholder="/Users/you/Models/model.gguf" value={draft.modelId}
            aria-invalid={pathHasError} aria-describedby={pathHasError ? 'custom-local-profile-path-error' : undefined}
            name="modelId" onBlur={blur} onChange={change} />
          {pathHasError && <span className={css.fieldError} id="custom-local-profile-path-error">{t('invalidModelPath')}</span>}
        </label>
        <label className={css.addField}>{t('modality')}
          <select className={css.select} value={draft.modality}
            name="modality" onChange={change}>
            <option value="text">{t('text')}</option>
            <option value="image">{t('image')}</option>
          </select>
        </label>
        <Button variant="primary" disabled={state.loading || isAdding || !idIsValid || !nameIsValid || !pathIsValid
          || idIsDuplicate} type="submit">{t(isAdding ? 'addingModel' : 'addModel')}</Button>
      </form>
    </fieldset>
    <Button disabled={state.loading} onClick={refresh}>{t('refresh')}</Button>
  </section>
}
