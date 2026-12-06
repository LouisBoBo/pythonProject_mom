/**
 * The file tree's create bar and the per-row management menu.
 *
 * The bar names a new entry or the replacement name of an existing one. The
 * menu is a floating card anchored to the row's ⋯ control: create inside a
 * folder, rename, or delete. Neither control sits inside the row button, so
 * opening a file and expanding a folder stay on that button.
 */
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './FilesBody.module.css'

/** Where the name field applies. */
export type ManageDraft =
  | { readonly kind: 'create'; readonly parentLabel: string }
  | { readonly kind: 'rename'; readonly from: string }

/** The name field under the path header. */
export function ManageBar({
  draft, name, error, busy, intentKey, t, onName, onCreate, onSave, onCancel, onRoot,
}: {
  draft: ManageDraft
  name: string
  error: string | undefined
  busy: boolean
  intentKey: number
  t: TranslateNS<'sidebarFiles'>
  onName: (value: string) => void
  onCreate: (kind: 'file' | 'directory') => void
  onSave: () => void
  onCancel: () => void
  onRoot: (() => void) | undefined
}): ReactNode {
  const input = useRef<HTMLInputElement>(null)
  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true
      return
    }
    const field = input.current
    if (field === null) return
    field.focus()
    field.select()
  }, [intentKey])
  const renaming = draft.kind === 'rename'
  return (
    <form
      className={css.composer}
      data-files-manage-bar
      onSubmit={(event) => {
        event.preventDefault()
        if (busy) return
        if (renaming) onSave()
        else onCreate('file')
      }}
    >
      <span className={css.composerLabel}>
        {renaming ? t('manage.renaming', { name: draft.from }) : draft.parentLabel}
      </span>
      <input
        ref={input}
        className={css.composerName}
        aria-label={t('manage.name')}
        value={name}
        disabled={busy}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => { onName(event.target.value) }}
      />
      {renaming
        ? (
          <>
            <button type="submit" className={css.composerAction} disabled={busy}>{t('manage.save')}</button>
            <button type="button" className={css.composerAction} disabled={busy} onClick={onCancel}>{t('manage.cancel')}</button>
          </>
        )
        : (
          <>
            <button type="submit" className={css.composerAction} disabled={busy}>{t('manage.newFile')}</button>
            <button
              type="button"
              className={css.composerAction}
              disabled={busy}
              onClick={() => { onCreate('directory') }}
            >
              {t('manage.newFolder')}
            </button>
            {onRoot !== undefined && (
              <button type="button" className={css.composerAction} disabled={busy} onClick={onRoot}>{t('manage.atRoot')}</button>
            )}
          </>
        )}
      {error !== undefined && <p className={css.composerError} data-files-manage-error>{error}</p>}
    </form>
  )
}

/** The floating row menu: create inside a folder, rename, or delete. */
export function ManageMenu({
  name, directory, open, armed, t, onToggle, onClose, onCreateHere, onRename, onDelete,
}: {
  name: string
  directory: boolean
  open: boolean
  armed: boolean
  t: TranslateNS<'sidebarFiles'>
  onToggle: () => void
  onClose: () => void
  onCreateHere: (() => void) | undefined
  onRename: () => void
  onDelete: () => void
}): ReactNode {
  const label = t('manage.menu', { name })
  const items = [
    ...(directory && onCreateHere !== undefined
      ? [{ id: 'here', label: t('manage.here') }]
      : []),
    { id: 'rename', label: t('manage.rename') },
    { id: 'delete', label: armed ? t('manage.confirmDelete') : t('manage.delete'), danger: true },
  ]
  return (
    <span className={css.manage}>
      <Menu
        open={open}
        onClose={onClose}
        portal
        align="end"
        dense
        items={items}
        onSelect={(id) => {
          if (id === 'here') {
            onCreateHere?.()
            onClose()
            return
          }
          if (id === 'rename') {
            onRename()
            onClose()
            return
          }
          if (id === 'delete') {
            // The first choice only arms the confirmation; the card stays open
            // with the confirm label until the second choice or an outside close.
            onDelete()
            if (armed) onClose()
          }
        }}
        anchor={(
          <button
            type="button"
            className={css.manageButton}
            data-files-manage
            aria-label={label}
            aria-expanded={open}
            title={label}
            onMouseDown={(event) => { event.preventDefault() }}
            onClick={(event) => {
              event.stopPropagation()
              event.preventDefault()
              onToggle()
            }}
          >
            ⋯
          </button>
        )}
      />
    </span>
  )
}
