/**
 * The file tree's body: the session's workspace root, listed one level at a time.
 *
 * Everything the tree keeps lives in its store, keyed by tab; everything it asks
 * for goes through its injected face. The component itself only decides what to
 * draw for each absolute path and what a click means: a directory toggles, a
 * file opens through the owner's `tabActions` for a `file:` viewer to claim, and
 * anything else is shown but refuses to open. Each file and directory also has
 * an `@` control, and the row itself can be dragged onto the composer, both of
 * which insert that path as a reference chip. On the desktop, the same rows
 * can create, rename, and delete entries inside the workspace. The header uses
 * the shared PathLabel for the root, followed by reload and workspace directory
 * actions.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DragEvent, ReactNode } from 'react'
import clsx from 'clsx'
import type { RemoteFailure } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore, TranslateNS,
} from '@deepseek-ai/dsh-client-ui-slots'
import {
  FileTypeIcon, IconFolderCloseRegular, IconFolderOpenRegular, IconRefreshOutlineRegular, Tooltip, classifyFileType,
  IconPauseOutlineRegular, IconPlayOutlineRegular, PathLabel,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import type { WorkspaceDirectoryEntry } from '@deepseek-ai/dsh-api-workspace-files/types'
import { childPath } from './face.ts'
import type { FilesInjected } from './face.ts'
import { ManageBar, ManageMenu } from './manage.tsx'
import type { ManageDraft } from './manage.tsx'
import { workspaceEntryCode, workspaceEntryName, workspaceFileManager } from './manage-bridge.ts'
import { beginWorkspaceFileMentionDrag, insertWorkspaceFileMention, workspaceFileMention } from './mention.ts'
import type { WorkspaceFileMention } from './mention.ts'
import type {} from './locales.ts'
import type { FilesTabState, createFilesStore } from './store.ts'
import css from './FilesBody.module.css'

/** The body's composed props: the tab it draws, its store, its face, and its copy. */
export type FilesBodyProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & PropsRenderSlots<'sidebar.right.tab.files.actions'>
  & PropsStore<ReturnType<typeof createFilesStore>>
  & FilesInjected
  & PropsLocale<'sidebarFiles'>

/** The last segment of an absolute path, for the create bar's folder label. */
function folderName(path: string): string {
  const parts = path.split(/[/\\]/).filter(part => part !== '')
  return parts[parts.length - 1] ?? path
}

/** Natural, case-insensitive name order, so `file2` precedes `file10`. */
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * Order one level's entries for display: directories first, then everything
 * else, each group by name. The endpoint's order is a listing fact; this is the
 * reader's.
 * @param entries - the listing as the endpoint returned it.
 * @returns a new array, directories first, then by name within each group.
 */
export function orderEntries(entries: readonly WorkspaceDirectoryEntry[]): WorkspaceDirectoryEntry[] {
  return [...entries].sort((left, right) => {
    const group = Number(right.type === 'directory') - Number(left.type === 'directory')
    return group !== 0 ? group : byName.compare(left.name, right.name)
  })
}

/**
 * Say why a directory could not be listed, in terms of the directory.
 * @param t - namespace-bound translate.
 * @param failure - the settled Remote failure.
 * @returns the line to show under the directory.
 */
export function failureLine(t: TranslateNS<'sidebarFiles'>, failure: RemoteFailure): string {
  switch (failure.code) {
    case 'workspace-file/not-found': return t('error.notFound')
    case 'workspace-file/outside-workspace': return t('error.outsideWorkspace')
    case 'workspace-file/not-directory': return t('error.notDirectory')
    // Carrier and unclassified host failures reach the reader as themselves:
    // this tree knows nothing useful to add to a transport-level message.
    default: return t('error.unavailable', { message: failure.message })
  }
}

/** What every level shares: the tab's tree, its gestures, and desktop file management when the shell provides it. */
interface TreeContext {
  readonly state: FilesTabState
  readonly sessionId: string
  readonly root: string
  readonly onToggle: (parent: string, path: string) => void
  readonly onOpen: (path: string) => void
  readonly t: TranslateNS<'sidebarFiles'>
  readonly manage?: {
    readonly menuPath: string | undefined
    readonly deleteArmed: boolean
    readonly toggleMenu: (path: string) => void
    readonly closeMenu: () => void
    readonly createHere: (parent: string) => void
    readonly beginRename: (path: string, name: string) => void
    readonly remove: (path: string) => void
  }
}

/** The `@` control beside a file or directory row. */
function MentionButton({ tree, mention, name }: {
  tree: TreeContext
  mention: WorkspaceFileMention | undefined
  name: string
}): ReactNode {
  const label = tree.t('mention.named', { name })
  return (
    <button
      type="button"
      className={css.mention}
      data-files-mention
      aria-label={label}
      title={mention === undefined ? tree.t('mention.unsupported') : label}
      disabled={mention === undefined}
      onMouseDown={(event) => { event.preventDefault() }}
      onClick={(event) => {
        event.stopPropagation()
        event.preventDefault()
        if (mention !== undefined) insertWorkspaceFileMention(mention)
      }}
    >
      @
    </button>
  )
}

/** One entry's row, and its children when it is an expanded directory. */
function Entry({ parent, entry, tree }: { parent: string; entry: WorkspaceDirectoryEntry; tree: TreeContext }): ReactNode {
  const path = childPath(parent, entry.name)
  if (entry.type === 'directory' || entry.type === 'file') {
    const directory = entry.type === 'directory'
    const expanded = directory && tree.state.expanded.includes(path)
    const mention = workspaceFileMention(tree.sessionId, tree.root, path, entry.name, directory)
    const onDragStart = (event: DragEvent<HTMLLIElement>): void => {
      beginWorkspaceFileMentionDrag(event, mention)
    }
    return (
      <li
        className={css.item}
        data-files-entry={directory ? 'directory' : 'file'}
        data-files-path={path}
        draggable={mention !== undefined}
        data-files-manageable={tree.manage === undefined ? undefined : 'true'}
        onDragStart={onDragStart}
      >
        <button
          type="button"
          className={css.row}
          {...(directory ? { 'aria-expanded': expanded } : {})}
          onClick={() => { directory ? tree.onToggle(parent, path) : tree.onOpen(path) }}
        >
          {directory
            ? (expanded ? <IconFolderOpenRegular className={css.icon} /> : <IconFolderCloseRegular className={css.icon} />)
            : <FileTypeIcon kind={classifyFileType(entry.name)} size={16} className={css.fileIcon} />}
          <span className={css.name}>{entry.name}</span>
        </button>
        <MentionButton tree={tree} mention={mention} name={entry.name} />
        {tree.manage !== undefined && (
          <ManageMenu
            name={entry.name}
            directory={directory}
            open={tree.manage.menuPath === path}
            armed={tree.manage.menuPath === path && tree.manage.deleteArmed}
            t={tree.t}
            onToggle={() => { tree.manage?.toggleMenu(path) }}
            onClose={() => { tree.manage?.closeMenu() }}
            onCreateHere={directory ? () => { tree.manage?.createHere(path) } : undefined}
            onRename={() => { tree.manage?.beginRename(path, entry.name) }}
            onDelete={() => { tree.manage?.remove(path) }}
          />
        )}
        {directory && expanded && <ul className={css.level}><Level path={path} tree={tree} /></ul>}
      </li>
    )
  }
  return (
    <li className={css.item} data-files-entry="other" data-files-path={path}>
      <span className={clsx(css.row, css.other)} aria-disabled="true" title={tree.t('entry.other')}>
        <span className={css.name}>{entry.name}</span>
      </span>
    </li>
  )
}

/** One directory's rows: its state while listing, its entries once listed. */
function Level({ path, tree }: { path: string; tree: TreeContext }): ReactNode {
  const { state, t } = tree
  const level = state.levels[path]
  if (level === undefined || level.kind === 'loading') {
    return <li className={css.note} data-files-row="loading">{t('loading')}</li>
  }
  if (level.kind === 'failed') {
    return (
      <li className={css.note} data-files-row="failed" data-files-code={level.failure.code}>
        {failureLine(t, level.failure)}
      </li>
    )
  }
  const entries = orderEntries(level.level.entries)
  return (
    <>
      {level.failure !== undefined && <li className={css.note} data-files-row="failed">{failureLine(t, level.failure)}</li>}
      {entries.length === 0 && <li className={css.note} data-files-row="empty">{t('empty')}</li>}
      {entries.map(entry => <Entry key={entry.name} parent={path} entry={entry} tree={tree} />)}
      {level.level.truncated && <li className={css.note} data-files-row="truncated">{t('truncated')}</li>}
    </>
  )
}

/** The file tree's body: the workspace root and whatever the reader has opened under it. */
export function FilesBody({
  useTabInfo, sessionId, useSessions, useStore, actions,
  start, refresh, setAutoRefresh, toggle, t, renderSlot,
}: FilesBodyProps): ReactNode {
  const { tab } = useTabInfo()
  const [menuPath, setMenuPath] = useState<string | undefined>()
  const [deleteArmed, setDeleteArmed] = useState(false)
  const [createParent, setCreateParent] = useState<string | undefined>()
  const [renameTarget, setRenameTarget] = useState<{ path: string; from: string } | undefined>()
  const [draftName, setDraftName] = useState('')
  const [manageError, setManageError] = useState<string | undefined>()
  const [manageBusy, setManageBusy] = useState(false)
  const [intentKey, setIntentKey] = useState(0)
  useEffect(() => tab.actions.bindCommands({ refresh: () => { refresh(tab.id) } }), [tab.actions, tab.id, refresh])
  const { signal, actions: tabActions } = tab
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
  const state = useStore(store => store.byTab[tab.id])
  const bodyRef = useRef<HTMLDivElement>(null)
  const scrollTopRef = useRef(0)
  // Come back where the reader was: loaded levels outlive the body in the
  // store, so a remounted tree lays out at its full height before this runs
  // and the stored offset re-lands exactly. A fresh tree stores 0.
  const seeded = state !== undefined
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (seeded && body !== null) {
      body.scrollTop = state.scrollTop
      scrollTopRef.current = body.scrollTop
    }
  }, [seeded])
  // Scrolling only moves the ref; the store hears about it once, on unmount,
  // so a scroll neither re-renders the tree nor writes after the owner's
  // abort has forgotten the bucket.
  useEffect(() => () => {
    if (seeded && !signal.aborted) actions.scrolled(tab.id, scrollTopRef.current)
  }, [seeded, signal, tab.id, actions])
  useEffect(() => {
    // A bucket gone because the record aborted must not be re-seeded by a
    // component that has not unmounted yet.
    if (state !== undefined || cwd === undefined || signal.aborted) return
    start(tab.id, cwd, signal)
  }, [state, cwd, tab.id, signal, start])

  if (cwd === undefined) {
    return (
      <div className={css.status} data-files-state="no-workspace">
        <p className={css.statusLine}>{t('noWorkspace')}</p>
      </div>
    )
  }
  if (state === undefined) return null
  const manager = workspaceFileManager()
  const failureText = (error: unknown): string => {
    const code = workspaceEntryCode(error)
    if (code === 'invalid-name') return t('manage.invalidName')
    if (code === 'exists') return t('manage.exists')
    if (code === 'outside') return t('manage.outside')
    if (code === 'missing') return t('manage.missing')
    if (code === 'refused') return t('manage.refused')
    return t('manage.failed')
  }
  const commit = (work: () => Promise<unknown>): void => {
    if (manager === undefined || manageBusy) return
    setManageBusy(true)
    setManageError(undefined)
    void work().then(() => {
      setDraftName('')
      setRenameTarget(undefined)
      setCreateParent(undefined)
      refresh(tab.id)
    }, (error: unknown) => {
      setManageError(failureText(error))
    }).finally(() => { setManageBusy(false) })
  }
  const submitName = (kind: 'file' | 'directory' | 'rename'): void => {
    if (manager === undefined) return
    const name = workspaceEntryName(draftName)
    if (name === undefined) {
      setManageError(t('manage.invalidName'))
      return
    }
    if (kind === 'rename') {
      if (renameTarget === undefined) return
      commit(() => manager.rename({
        sessionId, workspaceRoot: state.root, path: renameTarget.path, name,
      }))
      return
    }
    commit(() => manager.create({
      sessionId,
      workspaceRoot: state.root,
      parent: createParent ?? state.root,
      name,
      kind,
    }))
  }
  const tree: TreeContext = {
    state,
    sessionId,
    root: state.root,
    onToggle: (parent, path) => { toggle(tab.id, parent, path, state.expanded, signal) },
    // Every row is under the tree's root, so its address is session-relative.
    onOpen: (path) => { tabActions.openResource(fileAddressFor(sessionId, state.root, path)) },
    t,
    // exactOptionalPropertyTypes: omit `manage` when the desktop bridge is absent.
    ...manager === undefined ? {} : {
      manage: {
        menuPath,
        deleteArmed,
        toggleMenu: (path: string) => {
          setMenuPath(current => current === path ? undefined : path)
          setDeleteArmed(false)
        },
        closeMenu: () => {
          setMenuPath(undefined)
          setDeleteArmed(false)
        },
        createHere: (parent: string) => {
          setCreateParent(parent)
          setRenameTarget(undefined)
          setMenuPath(undefined)
          setDeleteArmed(false)
          setManageError(undefined)
          setIntentKey(value => value + 1)
        },
        beginRename: (path: string, name: string) => {
          setRenameTarget({ path, from: name })
          setDraftName(name)
          setMenuPath(undefined)
          setDeleteArmed(false)
          setManageError(undefined)
          setIntentKey(value => value + 1)
        },
        remove: (path: string) => {
          if (menuPath !== path || !deleteArmed) {
            setMenuPath(path)
            setDeleteArmed(true)
            return
          }
          setMenuPath(undefined)
          setDeleteArmed(false)
          commit(() => manager.remove({ sessionId, workspaceRoot: state.root, path }))
        },
      },
    },
  }
  const draft: ManageDraft = renameTarget === undefined
    ? { kind: 'create', parentLabel: createParent === undefined || createParent === state.root ? t('manage.inRoot') : t('manage.inFolder', { name: folderName(createParent) }) }
    : { kind: 'rename', from: renameTarget.from }
  const reload = (): void => {
    refresh(tab.id)
  }
  return (
    <div className={css.root} data-files-state="tree" data-files-root={state.root}>
      <div className={css.header}>
        <PathLabel path={state.root} className={css.path} data-files-path />
        <span hidden>
          <button type="button" className={css.tool} aria-label={t('autoRefresh')}
            aria-pressed={state.autoRefresh} data-files-auto-refresh
            title={t(state.autoRefresh ? 'autoRefresh.disable' : 'autoRefresh.enable')}
            onClick={() => { setAutoRefresh(tab.id, !state.autoRefresh) }}>
            {state.autoRefresh ? <IconPauseOutlineRegular /> : <IconPlayOutlineRegular />}
          </button>
        </span>
        <Tooltip label={t('reload')} shortcutKeys={tab.refreshShortcut?.keys} side="bottom" delayMs={500}>
          <button
            type="button"
            className={css.tool}
            aria-label={t('reload')}
            aria-keyshortcuts={tab.refreshShortcut?.aria}
            data-files-reload
            onClick={reload}
          >
            <IconRefreshOutlineRegular />
          </button>
        </Tooltip>
        {renderSlot('sidebar.right.tab.files.actions', {
          absolutePath: state.root,
        })}
      </div>
      {manager !== undefined && (
        <ManageBar
          draft={draft}
          name={draftName}
          error={manageError}
          busy={manageBusy}
          intentKey={intentKey}
          t={t}
          onName={setDraftName}
          onCreate={submitName}
          onSave={() => { submitName('rename') }}
          onCancel={() => {
            setRenameTarget(undefined)
            setDraftName('')
            setManageError(undefined)
          }}
          onRoot={createParent !== undefined && createParent !== state.root && renameTarget === undefined
            ? () => { setCreateParent(undefined) }
            : undefined}
        />
      )}
      <div
        ref={bodyRef}
        className={css.body}
        data-files-body
        onScroll={(event) => { scrollTopRef.current = event.currentTarget.scrollTop }}
      >
        <ul className={css.level}><Level path={state.root} tree={tree} /></ul>
      </div>
    </div>
  )
}
