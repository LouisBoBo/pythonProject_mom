/**
 * Desktop bridge for creating, renaming, and deleting a workspace entry.
 *
 * The file tree draws the controls. The Electron shell performs the change and
 * refuses a path outside the session workspace. A page without the bridge
 * keeps the tree read-only.
 */

/** Closed codes the shell reports as `workspace-entry/<code>`. */
export type WorkspaceEntryCode = 'invalid-name' | 'outside' | 'exists' | 'missing' | 'refused' | 'failed'

/** What the desktop preload exposes for the file tree. */
export interface WorkspaceFileManager {
  /** Create an empty file or a folder. @returns the created absolute path. */
  create(request: {
    sessionId: string
    workspaceRoot: string
    parent: string
    name: string
    kind: 'file' | 'directory'
  }): Promise<string>
  /** Rename an entry inside its current directory. @returns the new absolute path. */
  rename(request: { sessionId: string; workspaceRoot: string; path: string; name: string }): Promise<string>
  /** Delete an entry. A folder is deleted with its contents. */
  remove(request: { sessionId: string; workspaceRoot: string; path: string }): Promise<string>
}

/** Same name fence as the desktop shell, so the tree can refuse before the round trip. */
const RESERVED_ENTRY_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i

/**
 * Accept one file or folder name.
 * @param raw - the text in the name field.
 * @returns the trimmed name, or `undefined` when the shell would refuse it.
 */
export function workspaceEntryName(raw: string): string | undefined {
  const name = raw.trim()
  if (name.length === 0 || name.length > 240) return undefined
  if (name === '.' || name === '..') return undefined
  if (/[\\/\0<>:"|?*]/.test(name) || /[\u0001-\u001f]/.test(name)) return undefined
  if (/[. ]$/.test(name)) return undefined
  if (RESERVED_ENTRY_NAME.test(name)) return undefined
  return name
}

/** Read a shell failure out of an IPC rejection. */
export function workspaceEntryCode(error: unknown): WorkspaceEntryCode | undefined {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const code = /^workspace-entry\/(invalid-name|outside|exists|missing|refused|failed)/.exec(message)?.[1]
  if (code === 'invalid-name' || code === 'outside' || code === 'exists' || code === 'missing' || code === 'refused' || code === 'failed') {
    return code
  }
  return undefined
}

let manager: WorkspaceFileManager | undefined

/** Install or clear the manager the file tree calls. */
export function bindWorkspaceFileManager(next: WorkspaceFileManager | undefined): void {
  manager = next
}

/** The manager installed for this page, if the desktop shell exposed one. */
export function workspaceFileManager(): WorkspaceFileManager | undefined {
  return manager
}

/** The manager on `dshDesktop`, when this page is the desktop document. */
export function desktopWorkspaceFileManager(): WorkspaceFileManager | undefined {
  const desktop = (globalThis as { dshDesktop?: { workspaceFiles?: Partial<WorkspaceFileManager> } }).dshDesktop
  const bridge = desktop?.workspaceFiles
  if (typeof bridge?.create !== 'function' || typeof bridge.rename !== 'function' || typeof bridge.remove !== 'function') {
    return undefined
  }
  return bridge as WorkspaceFileManager
}
