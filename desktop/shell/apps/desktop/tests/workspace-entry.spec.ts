import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  readSessionWorkspaceRoot, runWorkspaceEntry, workspaceEntryName, workspaceEntrySessionId,
} from '../src/workspace-entry.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function temp(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-workspace-entry-'))
  roots.push(root)
  return root
}

const SESSION = 'session-11111111-2222-4333-8444-555555555555'

async function withSession(_root: string, cwd: string): Promise<string> {
  const home = await temp()
  const file = join(home, 'storages', 'session_projcache', 'sessions', `${SESSION}.json`)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ version: 7, record: { identity: { cwd } } }))
  return home
}

it('accepts a single file name and refuses a path segment', () => {
  expect(workspaceEntryName(' notes.txt ')).toBe('notes.txt')
  expect(() => workspaceEntryName('a/b')).toThrow('workspace-entry/invalid-name')
  expect(() => workspaceEntryName('..')).toThrow('workspace-entry/invalid-name')
  expect(() => workspaceEntryName('CON.txt')).toThrow('workspace-entry/invalid-name')
  expect(() => workspaceEntryName('trailing.')).toThrow('workspace-entry/invalid-name')
  expect(workspaceEntrySessionId(SESSION)).toBe(SESSION)
  expect(() => workspaceEntrySessionId('../x')).toThrow('workspace-entry/outside')
})

it('creates, renames, and deletes a file inside the workspace', async () => {
  const root = await temp()
  const created = await runWorkspaceEntry({
    action: 'create', sessionId: SESSION, workspaceRoot: root, parent: root, name: 'notes.txt', kind: 'file',
  })
  expect(await readFile(created, 'utf8')).toBe('')
  const renamed = await runWorkspaceEntry({
    action: 'rename', sessionId: SESSION, workspaceRoot: root, path: created, name: 'done.txt',
  })
  expect(await readFile(renamed, 'utf8')).toBe('')
  await runWorkspaceEntry({ action: 'delete', sessionId: SESSION, workspaceRoot: root, path: renamed })
  await expect(readFile(renamed, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})

it('creates a folder and removes it with a child', async () => {
  const root = await temp()
  const folder = await runWorkspaceEntry({
    action: 'create', sessionId: SESSION, workspaceRoot: root, parent: root, name: 'src', kind: 'directory',
  })
  await runWorkspaceEntry({
    action: 'create', sessionId: SESSION, workspaceRoot: root, parent: folder, name: 'a.ts', kind: 'file',
  })
  await runWorkspaceEntry({ action: 'delete', sessionId: SESSION, workspaceRoot: root, path: folder })
  await expect(readFile(join(folder, 'a.ts'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})

it('refuses a name that escapes the parent, an existing entry, and the workspace root', async () => {
  const root = await temp()
  await writeFile(join(root, 'notes.txt'), 'x')
  const outside = await temp()
  await expect(runWorkspaceEntry({
    action: 'create', sessionId: SESSION, workspaceRoot: root, parent: root, name: '..', kind: 'file',
  })).rejects.toThrow('workspace-entry/invalid-name')
  await expect(runWorkspaceEntry({
    action: 'create', sessionId: SESSION, workspaceRoot: root, parent: outside, name: 'a.txt', kind: 'file',
  })).rejects.toThrow('workspace-entry/outside')
  await expect(runWorkspaceEntry({
    action: 'create', sessionId: SESSION, workspaceRoot: root, parent: root, name: 'notes.txt', kind: 'file',
  })).rejects.toThrow('workspace-entry/exists')
  await expect(runWorkspaceEntry({
    action: 'delete', sessionId: SESSION, workspaceRoot: root, path: root,
  })).rejects.toThrow('workspace-entry/outside')
})

it('refuses to create through a junction that leaves the workspace', async () => {
  const root = await temp()
  const outside = await temp()
  await mkdir(join(outside, 'kept'))
  try {
    await symlink(outside, join(root, 'out'), 'junction')
  } catch (error) {
    expect(error).toMatchObject({ code: expect.stringMatching(/EPERM|ENOTSUP|EACCES/) })
    return
  }
  await expect(runWorkspaceEntry({
    action: 'create', sessionId: SESSION, workspaceRoot: root, parent: join(root, 'out'), name: 'a.txt', kind: 'file',
  })).rejects.toThrow('workspace-entry/outside')
  await expect(readFile(join(outside, 'a.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})

it('binds the claimed workspace root to the Session projection-cache cwd', async () => {
  const root = await temp()
  const decoy = await temp()
  const home = await withSession(root, root)
  expect(await readSessionWorkspaceRoot(home, SESSION)).toBe(root)
  const options = {
    resolveSessionWorkspaceRoot: (sessionId: string) => readSessionWorkspaceRoot(home, sessionId),
  }
  await expect(runWorkspaceEntry({
    action: 'create', sessionId: SESSION, workspaceRoot: decoy, parent: decoy, name: 'x.txt', kind: 'file',
  }, options)).rejects.toThrow('workspace-entry/outside')
  const created = await runWorkspaceEntry({
    action: 'create', sessionId: SESSION, workspaceRoot: root, parent: root, name: 'ok.txt', kind: 'file',
  }, options)
  expect(await readFile(created, 'utf8')).toBe('')
  await expect(runWorkspaceEntry({
    action: 'create', sessionId: 'session-missing-0000-0000-8000-000000000000',
    workspaceRoot: root, parent: root, name: 'no.txt', kind: 'file',
  }, options)).rejects.toThrow('workspace-entry/outside')
})
