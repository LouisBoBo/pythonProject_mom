// @vitest-environment jsdom
/** Workspace-file rows become `@` chips in the composer. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import { zh } from '../src/client/locales.ts'
import {
  WORKSPACE_FILE_MENTION,
  beginWorkspaceFileMentionDrag,
  bindWorkspaceFileMention,
  deliverWorkspaceFileMention,
  dragCarriesWorkspaceFileMention,
  insertWorkspaceFileMention,
  installWorkspaceFileMentionDrop,
  readWorkspaceFileMention,
  shellForMention,
  workspaceFileMention,
} from '../src/client/mention.ts'
import type { MentionShell, WorkspaceFileMention } from '../src/client/mention.ts'
import { mountBody, ROOT, SESSION } from './mount.client.tsx'

afterEach(() => {
  cleanup()
  bindWorkspaceFileMention(undefined)
})

const README = workspaceFileMention(SESSION, ROOT, `${ROOT}/README.md`, 'README.md', false)

function named(name: string): string {
  return zh['mention.named'].replace('{name}', name)
}

/** jsdom here has no DataTransfer. A map with the same setData/getData/types face is enough. */
class FakeTransfer {
  effectAllowed = 'none'
  dropEffect = 'none'
  private readonly store = new Map<string, string>()
  readonly types: string[] = []
  setData(type: string, value: string): void {
    this.store.set(type, value)
    if (!this.types.includes(type)) this.types.push(type)
  }
  getData(type: string): string {
    return this.store.get(type) ?? ''
  }
}

function dropOn(target: Element, transfer: FakeTransfer): void {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: transfer })
  target.dispatchEvent(event)
}

describe('workspaceFileMention', () => {
  it('writes a finished file or directory token under the workspace root', () => {
    expect(README).toEqual({
      sessionId: SESSION, ref: '@README.md', label: 'README.md', appearance: 'file', clipboardText: '@README.md',
    })
    expect(workspaceFileMention(SESSION, ROOT, `${ROOT}/src`, 'src', true)).toMatchObject({
      ref: '@src/', label: 'src/', appearance: 'folder',
    })
    expect(workspaceFileMention(SESSION, ROOT, `${ROOT}/my notes/a.md`, 'a.md', false)?.ref).toBe('@"my notes/a.md"')
    expect(workspaceFileMention(SESSION, 'D:\\work\\app', 'D:\\work\\app\\src\\a.ts', 'a.ts', false)?.ref).toBe('@src/a.ts')
    expect(workspaceFileMention(SESSION, 'D:\\work\\app', 'd:\\work\\app\\src\\a.ts', 'a.ts', false)?.ref).toBe('@src/a.ts')
    expect(workspaceFileMention(SESSION, '/', '/README.md', 'README.md', false)?.ref).toBe('@README.md')
  })

  it('refuses a path outside the workspace, a quote, or an empty name', () => {
    expect(workspaceFileMention(SESSION, ROOT, '/other/README.md', 'README.md', false)).toBeUndefined()
    expect(workspaceFileMention(SESSION, ROOT, `${ROOT}/a"b.md`, 'a"b.md', false)).toBeUndefined()
    expect(workspaceFileMention(SESSION, ROOT, `${ROOT}/..`, '..', false)).toBeUndefined()
    expect(workspaceFileMention(SESSION, ROOT, `${ROOT}/README.md`, '', false)).toBeUndefined()
  })
})

describe('composer delivery', () => {
  const mention = README!

  it('inserts the chip and returns focus to the composer', () => {
    const shell: MentionShell = { addFiles: vi.fn(() => true), focus: vi.fn(), notify: vi.fn() }
    const accepted = deliverWorkspaceFileMention(mention, () => shell, { blocked: () => zh['mention.blocked'] })
    expect(accepted).toBe(true)
    expect(shell.addFiles).toHaveBeenCalledWith([{
      source: 'reference', ref: '@README.md', label: 'README.md', appearance: 'file', clipboardText: '@README.md',
    }], [])
    expect(shell.focus).toHaveBeenCalledOnce()
    expect(shell.notify).not.toHaveBeenCalled()
  })

  it('reports a locked composer and does not move focus', () => {
    const shell: MentionShell = { addFiles: vi.fn(() => false), focus: vi.fn(), notify: vi.fn() }
    expect(deliverWorkspaceFileMention(mention, () => shell, { blocked: () => zh['mention.blocked'] })).toBe(false)
    expect(shell.notify).toHaveBeenCalledWith('error', zh['mention.blocked'])
    expect(shell.focus).not.toHaveBeenCalled()
  })

  it('does nothing when the session has no composer', () => {
    expect(deliverWorkspaceFileMention(mention, () => undefined, { blocked: () => zh['mention.blocked'] })).toBe(false)
  })

  it('resolves a retained session shell and ignores one that cannot be addressed', () => {
    const shell: MentionShell = { addFiles: vi.fn(() => true), focus: vi.fn(), notify: vi.fn() }
    const binding = { ctx: { scope: true } }
    const found = shellForMention({
      get: (name) => {
        if (name === 'sessions') return { binding: () => binding }
        if (name === 'conversation') return { input: { for: (actx: unknown) => actx === binding.ctx ? shell : undefined } }
        return undefined
      },
    }, SESSION)
    expect(found).toBe(shell)
    expect(shellForMention({ get: () => ({ binding: () => undefined }) }, SESSION)).toBeUndefined()
    expect(shellForMention({
      get: (name) => name === 'sessions'
        ? { binding: () => binding }
        : { input: { for: () => { throw new Error('not retained') } } },
    }, SESSION)).toBeUndefined()
  })
})

describe('drag onto the composer', () => {
  const mention: WorkspaceFileMention = README!

  it('round-trips a drag payload and drops it only on the composer card', () => {
    const inserted: WorkspaceFileMention[] = []
    bindWorkspaceFileMention((value) => { inserted.push(value); return true })
    const data = new FakeTransfer()
    beginWorkspaceFileMentionDrag({
      preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: data as unknown as DataTransfer,
    }, mention)
    expect(dragCarriesWorkspaceFileMention(data as unknown as DataTransfer)).toBe(true)
    expect(readWorkspaceFileMention(data.getData(WORKSPACE_FILE_MENTION))).toEqual(mention)
    expect(readWorkspaceFileMention('{')).toBeUndefined()
    expect(readWorkspaceFileMention(JSON.stringify({ ...mention, ref: 'README.md' }))).toBeUndefined()

    const remove = installWorkspaceFileMentionDrop()
    const card = document.createElement('div')
    card.setAttribute('data-composer-card', '')
    card.setAttribute('data-session-id', SESSION)
    const other = document.createElement('div')
    other.setAttribute('data-composer-card', '')
    other.setAttribute('data-session-id', 'session-other')
    const untagged = document.createElement('div')
    untagged.setAttribute('data-composer-card', '')
    const outside = document.createElement('div')
    document.body.append(card, other, untagged, outside)
    dropOn(card, data)
    dropOn(other, data)
    dropOn(untagged, data)
    dropOn(outside, data)
    expect(inserted).toEqual([mention])
    remove()
    dropOn(card, data)
    expect(inserted).toEqual([mention])
  })
})

describe('FilesBody mention control', () => {
  it('mentions a file from its @ control without opening it, and a directory without toggling it', async () => {
    const inserted: WorkspaceFileMention[] = []
    bindWorkspaceFileMention((value) => { inserted.push(value); return true })
    const { view, script, tabActions } = mountBody()
    await act(() => script.watches.ready(ROOT))
    await act(() => script.settle({ ok: true, value: {
      entries: [
        { name: 'README.md', type: 'file', size: 12 },
        { name: 'src', type: 'directory' },
      ],
      truncated: false,
    } }))
    fireEvent.click(view.getByRole('button', { name: named('README.md') }))
    expect(inserted.map(item => item.ref)).toEqual(['@README.md'])
    expect(tabActions.openResource).not.toHaveBeenCalled()

    const lists = script.list.mock.calls.length
    fireEvent.click(view.getByRole('button', { name: named('src') }))
    expect(inserted.map(item => item.ref)).toEqual(['@README.md', '@src/'])
    expect(script.list).toHaveBeenCalledTimes(lists)
    expect(view.container.querySelector(`[data-files-path="${ROOT}/src"] > button`)?.getAttribute('aria-expanded')).toBe('false')
  })

  it('puts the same mention on the row drag', async () => {
    const { view, script } = mountBody()
    await act(() => script.watches.ready(ROOT))
    await act(() => script.settle({ ok: true, value: {
      entries: [{ name: 'README.md', type: 'file', size: 12 }],
      truncated: false,
    } }))
    const row = view.container.querySelector(`[data-files-path="${ROOT}/README.md"]`)!
    const data = new FakeTransfer()
    fireEvent.dragStart(row, { dataTransfer: data })
    expect(readWorkspaceFileMention(data.getData(WORKSPACE_FILE_MENTION))?.ref).toBe('@README.md')
  })
})
