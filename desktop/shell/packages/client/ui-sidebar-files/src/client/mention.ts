/**
 * Turn a workspace-file row into an `@` chip in that session's composer.
 *
 * The chip text matches a finished file mention: a directory keeps its trailing
 * slash inside the token (`@src/` or `@"my dir/"`), the same spelling the
 * composer writes when a folder is dropped onto the input. The row button and
 * a drag onto the composer card both go through this module; the conversation
 * shell is resolved lazily so the file tree does not import the composer.
 */
/** Drag payload for a workspace file or directory. Custom, same-document only. */
export const WORKSPACE_FILE_MENTION = 'application/x-dsh-workspace-file'

/** One file or directory ready to insert as a reference chip. */
export interface WorkspaceFileMention {
  readonly sessionId: string
  readonly ref: string
  readonly label: string
  readonly appearance: 'file' | 'folder'
  readonly clipboardText: string
}

/** Reference fields the composer shell already accepts on `addFiles`. */
interface MentionReference {
  readonly source: 'reference'
  readonly ref: string
  readonly label: string
  readonly appearance: 'file' | 'folder'
  readonly clipboardText: string
}

/** The slice of the session input shell this bridge calls. */
export interface MentionShell {
  addFiles(references: readonly MentionReference[], ids: readonly []): boolean
  focus(): void
  notify(level: 'info' | 'error', text: string): void
}

/** Copy looked up when a mention is refused. */
export interface MentionFeedback {
  blocked(): string
}

const MENTION_TEXT = /^@(?:[^\s"\u0000-\u001f\u007f-\u009f]+|"[^"\u0000-\u001f\u007f-\u009f]+")$/u

let insertMention: ((mention: WorkspaceFileMention) => boolean) | undefined

/** Install or clear the composer inserter. The file tree calls whichever is current. */
export function bindWorkspaceFileMention(insert: ((mention: WorkspaceFileMention) => boolean) | undefined): void {
  insertMention = insert
}

/**
 * Insert one mention with the current inserter.
 * @returns whether a chip was added.
 */
export function insertWorkspaceFileMention(mention: WorkspaceFileMention): boolean {
  return insertMention?.(mention) ?? false
}

/**
 * Workspace-relative `@` token for one tree row.
 * @param sessionId - session whose composer receives the chip.
 * @param root - absolute workspace root, `/` or `\` separators.
 * @param absolutePath - absolute path of the row.
 * @param name - the row's basename, shown on the chip.
 * @param directory - whether the row is a directory.
 * @returns the chip, or undefined when the path is outside the workspace or the mention grammar cannot carry it.
 */
export function workspaceFileMention(
  sessionId: string,
  root: string,
  absolutePath: string,
  name: string,
  directory: boolean,
): WorkspaceFileMention | undefined {
  const relative = relativeWorkspacePath(root, absolutePath)
  if (relative === undefined || name === '') return undefined
  const path = directory ? `${relative}/` : relative
  const ref = mentionText(path)
  if (ref === undefined) return undefined
  return {
    sessionId,
    ref,
    label: directory ? `${name}/` : name,
    appearance: directory ? 'folder' : 'file',
    clipboardText: ref,
  }
}

/** Start a drag whose drop on the composer inserts `mention`. */
export function beginWorkspaceFileMentionDrag(
  event: { preventDefault(): void; stopPropagation(): void; dataTransfer: DataTransfer | null },
  mention: WorkspaceFileMention | undefined,
): void {
  if (mention === undefined || event.dataTransfer === null) {
    event.preventDefault()
    return
  }
  event.stopPropagation()
  event.dataTransfer.setData(WORKSPACE_FILE_MENTION, JSON.stringify(mention))
  event.dataTransfer.effectAllowed = 'copy'
}

/**
 * Read a drag payload back into a mention.
 * @param raw - `dataTransfer.getData` for {@link WORKSPACE_FILE_MENTION}.
 * @returns the mention, or undefined when the payload is not one this module wrote.
 */
export function readWorkspaceFileMention(raw: string): WorkspaceFileMention | undefined {
  let value: unknown
  try { value = JSON.parse(raw) } catch { return undefined }
  if (typeof value !== 'object' || value === null) return undefined
  const row = value as Record<string, unknown>
  if (typeof row.sessionId !== 'string' || row.sessionId.length === 0 || row.sessionId.length > 200) return undefined
  if (typeof row.ref !== 'string' || !MENTION_TEXT.test(row.ref) || row.ref.length > 4096) return undefined
  if (typeof row.label !== 'string' || row.label.length === 0 || row.label.length > 512) return undefined
  if (row.label.includes('\n') || row.label.includes('\r')) return undefined
  if (row.appearance !== 'file' && row.appearance !== 'folder') return undefined
  return {
    sessionId: row.sessionId,
    ref: row.ref,
    label: row.label,
    appearance: row.appearance,
    clipboardText: row.ref,
  }
}

/**
 * Insert `mention` into its session composer.
 * @param mention - chip to insert.
 * @param resolveShell - resident input shell for that session, when one can be addressed.
 * @param feedback - refusal copy.
 * @returns whether the chip was added.
 */
export function deliverWorkspaceFileMention(
  mention: WorkspaceFileMention,
  resolveShell: (sessionId: string) => MentionShell | undefined,
  feedback: MentionFeedback,
): boolean {
  const shell = resolveShell(mention.sessionId)
  if (shell === undefined) return false
  const reference: MentionReference = {
    source: 'reference',
    ref: mention.ref,
    label: mention.label,
    appearance: mention.appearance,
    clipboardText: mention.clipboardText,
  }
  if (shell.addFiles([reference], []) !== true) {
    shell.notify('error', feedback.blocked())
    return false
  }
  shell.focus()
  return true
}

/**
 * Resolve the session composer shell without importing the conversation package.
 * `input.for` creates the shell when the session is retained and throws otherwise.
 */
export function shellForMention(ctx: { get(name: string): unknown }, sessionId: string): MentionShell | undefined {
  const sessions = ctx.get('sessions') as { binding?(id: string): { ctx: unknown } | undefined } | undefined
  const binding = sessions?.binding?.(sessionId)
  if (binding === undefined) return undefined
  const conversation = ctx.get('conversation') as { input?: { for?(actx: unknown): MentionShell } } | undefined
  if (typeof conversation?.input?.for !== 'function') return undefined
  try {
    const shell = conversation.input.for(binding.ctx)
    if (typeof shell?.addFiles !== 'function' || typeof shell.focus !== 'function' || typeof shell.notify !== 'function') {
      return undefined
    }
    return shell
  } catch {
    return undefined
  }
}

/** Whether this drag carries a workspace-file mention. */
export function dragCarriesWorkspaceFileMention(transfer: DataTransfer | null): boolean {
  if (transfer === null) return false
  const types = transfer.types as ArrayLike<string> & {
    contains?: (value: string) => boolean
    includes?: (value: string) => boolean
  }
  if (typeof types.includes === 'function') return types.includes(WORKSPACE_FILE_MENTION)
  if (typeof types.contains === 'function') return types.contains(WORKSPACE_FILE_MENTION)
  return Array.from(types).includes(WORKSPACE_FILE_MENTION)
}

/**
 * Accept a workspace-file drag only when it is released on the composer card.
 * Capture-phase so the editor does not also insert the payload as plain text.
 * @returns cleanup for the two listeners.
 */
export function installWorkspaceFileMentionDrop(): () => void {
  const onComposer = (event: DragEvent): { transfer: DataTransfer; sessionId: string } | null => {
    const transfer = event.dataTransfer
    if (!dragCarriesWorkspaceFileMention(transfer) || transfer === null) return null
    const target = event.target
    if (!(target instanceof Element)) return null
    const card = target.closest('[data-composer-card]')
    if (!(card instanceof Element)) return null
    // The composer card names its Session; a drag from another Session's tree
    // must not land a chip in this input.
    const sessionId = card.getAttribute('data-session-id')
    if (sessionId === null || sessionId === '') return null
    return { transfer, sessionId }
  }
  const onDragOver = (event: DragEvent): void => {
    const hit = onComposer(event)
    if (hit === null) return
    event.preventDefault()
    event.stopPropagation()
    hit.transfer.dropEffect = 'copy'
  }
  const onDrop = (event: DragEvent): void => {
    const hit = onComposer(event)
    if (hit === null) return
    event.preventDefault()
    event.stopPropagation()
    const mention = readWorkspaceFileMention(hit.transfer.getData(WORKSPACE_FILE_MENTION))
    if (mention !== undefined && mention.sessionId === hit.sessionId) insertWorkspaceFileMention(mention)
  }
  document.addEventListener('dragover', onDragOver, true)
  document.addEventListener('drop', onDrop, true)
  return () => {
    document.removeEventListener('dragover', onDragOver, true)
    document.removeEventListener('drop', onDrop, true)
  }
}

/**
 * Path of `absolutePath` relative to `root`, with `/` separators.
 * @returns undefined when `absolutePath` is not inside `root`.
 */
function relativeWorkspacePath(root: string, absolutePath: string): string | undefined {
  const slash = (value: string): string => value.replace(/\\/g, '/')
  const rooted = slash(root)
  const full = slash(absolutePath)
  if (rooted === '/') {
    if (full === '/' || !full.startsWith('/')) return undefined
    return full.slice(1)
  }
  const base = rooted.replace(/\/+$/u, '')
  if (base === '') return undefined
  const prefix = `${base}/`
  const fold = (value: string): string => /^[A-Za-z]:/u.test(base) ? value.toLowerCase() : value
  if (!fold(full).startsWith(fold(prefix))) return undefined
  const relative = full.slice(prefix.length)
  if (relative === '' || relative.split('/').includes('..')) return undefined
  return relative
}

/** Finished `@` token. Quoted when the path contains whitespace; undefined when it cannot be written safely. */
function mentionText(path: string): string | undefined {
  if (path === '' || /[\u0000-\u001f\u007f-\u009f"]/u.test(path)) return undefined
  if (/\s/u.test(path)) return `@"${path}"`
  return `@${path}`
}
