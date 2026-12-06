/**
 * Create, rename, and delete one workspace entry for the desktop file tree.
 *
 * The renderer names the workspace root, the entry, and the Session. This
 * module resolves the Session's cwd from Host projection cache, refuses a
 * claimed root that is not that cwd, then refuses anything that is not
 * strictly inside the resolved root. A symlink or junction whose target
 * leaves the root is refused; a link that stays inside is removed as a link,
 * not followed.
 */
import { readFile, lstat, mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'

/** Closed failure vocabulary. The message is `workspace-entry/<code>` so IPC keeps it. */
export type WorkspaceEntryCode = 'invalid-name' | 'outside' | 'exists' | 'missing' | 'refused' | 'failed'

/** One refused workspace change. */
export class WorkspaceEntryError extends Error {
  readonly code: WorkspaceEntryCode

  /** @param code - closed failure. */
  constructor(code: WorkspaceEntryCode) {
    super(`workspace-entry/${code}`)
    this.name = 'WorkspaceEntryError'
    this.code = code
  }
}

/** How main supplies the Session's workspace root without trusting the renderer. */
export interface WorkspaceEntryOptions {
  /**
   * Resolve the Host-recorded cwd for one Session id.
   * @returns the absolute workspace root, or undefined when the Session is unknown.
   */
  readonly resolveSessionWorkspaceRoot?: (sessionId: string) => Promise<string | undefined>
}

/** Device names Windows refuses even with an extension, such as `CON.txt`. */
const RESERVED_ENTRY_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i

/**
 * Accept one file or folder name.
 * @param raw - the name the reader typed.
 * @returns the trimmed name.
 */
export function workspaceEntryName(raw: unknown): string {
  if (typeof raw !== 'string') throw new WorkspaceEntryError('invalid-name')
  const name = raw.trim()
  if (name.length === 0 || name.length > 240) throw new WorkspaceEntryError('invalid-name')
  if (name === '.' || name === '..') throw new WorkspaceEntryError('invalid-name')
  if (/[\\/\0<>:"|?*]/.test(name) || /[\u0001-\u001f]/.test(name)) throw new WorkspaceEntryError('invalid-name')
  if (/[. ]$/.test(name)) throw new WorkspaceEntryError('invalid-name')
  if (RESERVED_ENTRY_NAME.test(name)) throw new WorkspaceEntryError('invalid-name')
  return name
}

/** A Session id that can only name a single projection-cache file. */
export function workspaceEntrySessionId(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 200) throw new WorkspaceEntryError('outside')
  if (raw !== basename(raw) || raw === '.' || raw === '..') throw new WorkspaceEntryError('outside')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(raw)) throw new WorkspaceEntryError('outside')
  return raw
}

/**
 * Read the Host projection-cache cwd for one Session.
 * @param dshHome - desktop data root (`DSH_HOME`).
 * @param sessionId - Session identity as the Client holds it.
 * @returns the absolute cwd, or undefined when the Session is not recorded.
 */
export async function readSessionWorkspaceRoot(dshHome: string, sessionId: string): Promise<string | undefined> {
  const id = workspaceEntrySessionId(sessionId)
  const file = join(dshHome, 'storages', 'session_projcache', 'sessions', `${id}.json`)
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return undefined
  }
  if (text.length > 2_000_000) return undefined
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof body !== 'object' || body === null) return undefined
  const record = (body as { record?: unknown }).record
  if (typeof record !== 'object' || record === null) return undefined
  const identity = (record as { identity?: unknown }).identity
  if (typeof identity !== 'object' || identity === null) return undefined
  const cwd = (identity as { cwd?: unknown }).cwd
  return typeof cwd === 'string' && cwd.length > 0 && cwd.length <= 4096 ? cwd : undefined
}

/** A path the renderer claims is absolute, bounded so a huge string never reaches the filesystem. */
function absolutePath(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096 || raw.includes('\0') || !isAbsolute(raw)) {
    throw new WorkspaceEntryError('outside')
  }
  return raw
}

/** Whether `target` is a real descendant of `root`, after both have been canonicalized. */
function insideRoot(root: string, target: string): boolean {
  const prefix = root.endsWith(sep) ? root : root + sep
  const left = process.platform === 'win32' ? prefix.toLowerCase() : prefix
  const right = process.platform === 'win32' ? target.toLowerCase() : target
  return right.startsWith(left)
}

/** Whether two canonical paths name the same directory. */
function sameRoot(left: string, right: string): boolean {
  if (process.platform === 'win32') return left.toLowerCase() === right.toLowerCase()
  return left === right
}

/** The workspace root as a real directory. */
async function workspaceRootOf(raw: unknown): Promise<string> {
  const requested = absolutePath(raw)
  let root: string
  try {
    root = await realpath(requested)
  } catch (error) {
    throw filesystemFailure(error, 'missing')
  }
  const stat = await lstat(root)
  if (!stat.isDirectory()) throw new WorkspaceEntryError('refused')
  return root
}

/**
 * Bind the renderer's claimed root to the Session's Host-recorded cwd.
 * @returns the canonical workspace root that every later check uses.
 */
async function boundWorkspaceRoot(
  claimed: unknown,
  sessionId: unknown,
  options: WorkspaceEntryOptions,
): Promise<string> {
  const root = await workspaceRootOf(claimed)
  if (options.resolveSessionWorkspaceRoot === undefined) return root
  const id = workspaceEntrySessionId(sessionId)
  const recorded = await options.resolveSessionWorkspaceRoot(id)
  if (recorded === undefined) throw new WorkspaceEntryError('outside')
  const expected = await workspaceRootOf(recorded)
  if (!sameRoot(root, expected)) throw new WorkspaceEntryError('outside')
  return expected
}

/**
 * A directory that is the workspace root or a real directory inside it.
 * @param root - canonical workspace root.
 * @param raw - absolute parent the renderer asked for.
 */
async function parentInside(root: string, raw: unknown): Promise<string> {
  const requested = absolutePath(raw)
  let parent: string
  try {
    parent = await realpath(requested)
  } catch (error) {
    throw filesystemFailure(error, 'missing')
  }
  if (parent !== root && !insideRoot(root, parent)) throw new WorkspaceEntryError('outside')
  const stat = await lstat(parent)
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new WorkspaceEntryError('refused')
  return parent
}

/** Map a filesystem rejection onto the closed vocabulary. Node's path text stays on this side. */
function filesystemFailure(error: unknown, fallback: WorkspaceEntryCode): WorkspaceEntryError {
  if (error instanceof WorkspaceEntryError) return error
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
  if (code === 'EEXIST') return new WorkspaceEntryError('exists')
  if (code === 'ENOENT') return new WorkspaceEntryError('missing')
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY' || code === 'ENOTEMPTY' || code === 'EISDIR') {
    return new WorkspaceEntryError('refused')
  }
  return new WorkspaceEntryError(fallback)
}

/** The existing leaf inside the workspace. The leaf itself is not followed. */
async function leafInside(root: string, raw: unknown): Promise<string> {
  const requested = absolutePath(raw)
  const parent = await parentInside(root, dirname(requested))
  const leaf = basename(requested)
  if (leaf === '' || leaf === '.' || leaf === '..') throw new WorkspaceEntryError('refused')
  const source = join(parent, leaf)
  if (!insideRoot(root, source)) throw new WorkspaceEntryError('outside')
  try {
    await lstat(source)
  } catch (error) {
    throw filesystemFailure(error, 'missing')
  }
  return source
}

/**
 * Create an empty file or a directory.
 * @param workspaceRoot - absolute session workspace claimed by the renderer.
 * @param parent - absolute directory that will contain the entry.
 * @param name - one path segment.
 * @param kind - file or directory.
 * @param sessionId - Session whose Host-recorded cwd must match `workspaceRoot`.
 * @param options - Host cwd lookup.
 * @returns the created absolute path.
 */
export async function createWorkspaceEntry(
  workspaceRoot: unknown,
  parent: unknown,
  name: unknown,
  kind: unknown,
  sessionId: unknown,
  options: WorkspaceEntryOptions = {},
): Promise<string> {
  if (kind !== 'file' && kind !== 'directory') throw new WorkspaceEntryError('refused')
  const root = await boundWorkspaceRoot(workspaceRoot, sessionId, options)
  const directory = await parentInside(root, parent)
  const entry = workspaceEntryName(name)
  const target = join(directory, entry)
  if (!insideRoot(root, target)) throw new WorkspaceEntryError('outside')
  try {
    if (kind === 'directory') await mkdir(target)
    else await writeFile(target, '', { flag: 'wx' })
  } catch (error) {
    throw filesystemFailure(error, 'failed')
  }
  return target
}

/**
 * Rename one entry inside its current directory.
 * @param workspaceRoot - absolute session workspace claimed by the renderer.
 * @param path - absolute existing entry.
 * @param name - the new single segment.
 * @param sessionId - Session whose Host-recorded cwd must match `workspaceRoot`.
 * @param options - Host cwd lookup.
 * @returns the entry's absolute path after the rename.
 */
export async function renameWorkspaceEntry(
  workspaceRoot: unknown,
  path: unknown,
  name: unknown,
  sessionId: unknown,
  options: WorkspaceEntryOptions = {},
): Promise<string> {
  const root = await boundWorkspaceRoot(workspaceRoot, sessionId, options)
  const source = await leafInside(root, path)
  const entry = workspaceEntryName(name)
  const target = join(dirname(source), entry)
  if (!insideRoot(root, target)) throw new WorkspaceEntryError('outside')
  if (target === source) return source
  try {
    await rename(source, target)
  } catch (error) {
    throw filesystemFailure(error, 'failed')
  }
  return target
}

/**
 * Delete one entry. A directory is removed with its contents. The workspace root is refused.
 * @param workspaceRoot - absolute session workspace claimed by the renderer.
 * @param path - absolute existing entry.
 * @param sessionId - Session whose Host-recorded cwd must match `workspaceRoot`.
 * @param options - Host cwd lookup.
 */
export async function deleteWorkspaceEntry(
  workspaceRoot: unknown,
  path: unknown,
  sessionId: unknown,
  options: WorkspaceEntryOptions = {},
): Promise<void> {
  const root = await boundWorkspaceRoot(workspaceRoot, sessionId, options)
  const source = await leafInside(root, path)
  let stat: Awaited<ReturnType<typeof lstat>>
  try {
    stat = await lstat(source)
  } catch (error) {
    throw filesystemFailure(error, 'missing')
  }
  if (!stat.isSymbolicLink() && stat.isDirectory()) {
    const real = await realpath(source)
    if (real === root) throw new WorkspaceEntryError('refused')
  }
  try {
    await rm(source, { recursive: stat.isDirectory() && !stat.isSymbolicLink() })
  } catch (error) {
    throw filesystemFailure(error, 'failed')
  }
}

/**
 * Run one renderer request.
 * @param request - `create`, `rename`, or `delete` with the paths the file tree is showing.
 * @param options - Host cwd lookup. Production always supplies it.
 * @returns the resulting absolute path, or an empty string after a delete.
 */
export async function runWorkspaceEntry(request: unknown, options: WorkspaceEntryOptions = {}): Promise<string> {
  if (typeof request !== 'object' || request === null) throw new WorkspaceEntryError('refused')
  const body = request as {
    action?: unknown
    sessionId?: unknown
    workspaceRoot?: unknown
    parent?: unknown
    path?: unknown
    name?: unknown
    kind?: unknown
  }
  if (body.action === 'create') {
    return createWorkspaceEntry(body.workspaceRoot, body.parent, body.name, body.kind, body.sessionId, options)
  }
  if (body.action === 'rename') {
    return renameWorkspaceEntry(body.workspaceRoot, body.path, body.name, body.sessionId, options)
  }
  if (body.action === 'delete') {
    await deleteWorkspaceEntry(body.workspaceRoot, body.path, body.sessionId, options)
    return ''
  }
  throw new WorkspaceEntryError('refused')
}
