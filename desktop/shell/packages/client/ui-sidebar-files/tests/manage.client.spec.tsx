// @vitest-environment jsdom
/** Desktop file management on the workspace tree: create, rename, and delete. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import { zh } from '../src/client/locales.ts'
import { bindWorkspaceFileManager, workspaceEntryName } from '../src/client/manage-bridge.ts'
import type { WorkspaceFileManager } from '../src/client/manage-bridge.ts'
import { mountBody, ROOT, SESSION } from './mount.client.tsx'

afterEach(() => {
  cleanup()
  bindWorkspaceFileManager(undefined)
})

function manager(): WorkspaceFileManager {
  return {
    create: vi.fn(async () => `${ROOT}/created`),
    rename: vi.fn(async () => `${ROOT}/renamed`),
    remove: vi.fn(async () => ''),
  }
}

async function listed() {
  const hands = mountBody()
  await act(() => hands.script.watches.ready(ROOT))
  await act(() => hands.script.settle({ ok: true, value: {
    entries: [
      { name: 'README.md', type: 'file', size: 12 },
      { name: 'src', type: 'directory' },
    ],
    truncated: false,
  } }))
  return hands
}

describe('workspaceEntryName', () => {
  it('trims a single segment and refuses a path', () => {
    expect(workspaceEntryName(' notes.txt ')).toBe('notes.txt')
    expect(workspaceEntryName('a/b')).toBeUndefined()
    expect(workspaceEntryName('..')).toBeUndefined()
    expect(workspaceEntryName('CON.txt')).toBeUndefined()
  })
})

describe('FilesBody file management', () => {
  it('stays read-only when the desktop bridge is absent', async () => {
    const { view } = await listed()
    expect(view.container.querySelector('[data-files-manage-bar]')).toBeNull()
    expect(view.container.querySelector('[data-files-manage]')).toBeNull()
  })

  it('creates a file in the workspace root and a folder in the chosen directory', async () => {
    const bridge = manager()
    bindWorkspaceFileManager(bridge)
    const { view, script, tabActions } = await listed()
    fireEvent.change(view.getByRole('textbox', { name: zh['manage.name'] }), { target: { value: 'notes.txt' } })
    await act(async () => { fireEvent.click(view.getByRole('button', { name: zh['manage.newFile'] })) })
    expect(bridge.create).toHaveBeenCalledWith({
      sessionId: SESSION, workspaceRoot: ROOT, parent: ROOT, name: 'notes.txt', kind: 'file',
    })
    expect(script.list).toHaveBeenCalledTimes(2)

    fireEvent.click(view.getByRole('button', { name: '管理“src”' }))
    expect(tabActions.openResource).not.toHaveBeenCalled()
    expect(view.container.querySelector(`[data-files-path="${ROOT}/src"] > button`)?.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(view.getByRole('menuitem', { name: zh['manage.here'] }))
    expect(view.container.querySelector('[data-files-manage-bar]')?.textContent).toContain('在“src”中新建')
    fireEvent.change(view.getByRole('textbox', { name: zh['manage.name'] }), { target: { value: 'lib' } })
    await act(async () => { fireEvent.click(view.getByRole('button', { name: zh['manage.newFolder'] })) })
    expect(bridge.create).toHaveBeenLastCalledWith({
      sessionId: SESSION, workspaceRoot: ROOT, parent: `${ROOT}/src`, name: 'lib', kind: 'directory',
    })
  })

  it('renames and deletes from a floating menu without opening the row', async () => {
    const bridge = manager()
    bindWorkspaceFileManager(bridge)
    const { view, tabActions } = await listed()
    fireEvent.click(view.getByRole('button', { name: '管理“README.md”' }))
    fireEvent.click(view.getByRole('menuitem', { name: zh['manage.rename'] }))
    expect(tabActions.openResource).not.toHaveBeenCalled()
    const field = view.getByRole('textbox', { name: zh['manage.name'] }) as HTMLInputElement
    expect(field.value).toBe('README.md')
    fireEvent.change(field, { target: { value: 'done.md' } })
    await act(async () => { fireEvent.click(view.getByRole('button', { name: zh['manage.save'] })) })
    expect(bridge.rename).toHaveBeenCalledWith({
      sessionId: SESSION, workspaceRoot: ROOT, path: `${ROOT}/README.md`, name: 'done.md',
    })

    fireEvent.click(view.getByRole('button', { name: '管理“README.md”' }))
    fireEvent.click(view.getByRole('menuitem', { name: zh['manage.delete'] }))
    expect(bridge.remove).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(view.getByRole('menuitem', { name: zh['manage.confirmDelete'] })) })
    expect(bridge.remove).toHaveBeenCalledWith({
      sessionId: SESSION, workspaceRoot: ROOT, path: `${ROOT}/README.md`,
    })
  })

  it('keeps an invalid or rejected name in the field', async () => {
    const bridge = manager()
    bridge.create = vi.fn(async () => { throw new Error('workspace-entry/exists') })
    bindWorkspaceFileManager(bridge)
    const { view, script } = await listed()
    fireEvent.change(view.getByRole('textbox', { name: zh['manage.name'] }), { target: { value: '../x' } })
    fireEvent.click(view.getByRole('button', { name: zh['manage.newFile'] }))
    expect(bridge.create).not.toHaveBeenCalled()
    expect(view.container.querySelector('[data-files-manage-error]')?.textContent).toBe(zh['manage.invalidName'])

    fireEvent.change(view.getByRole('textbox', { name: zh['manage.name'] }), { target: { value: 'notes.txt' } })
    await act(async () => { fireEvent.click(view.getByRole('button', { name: zh['manage.newFile'] })) })
    expect(view.container.querySelector('[data-files-manage-error]')?.textContent).toBe(zh['manage.exists'])
    expect(script.list).toHaveBeenCalledTimes(1)
  })
})
