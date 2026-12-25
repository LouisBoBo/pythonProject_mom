// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { BootPage } from '../src/boot-page.ts'

afterEach(() => { document.body.innerHTML = '' })

function mount() {
  const el = document.createElement('div')
  document.body.append(el)
  return { el, page: new BootPage(el) }
}

describe('BootPage', () => {
  it('replaces a static startup placeholder instead of stacking another screen', () => {
    const el = document.createElement('div')
    el.innerHTML = '<div data-dsh-boot=""><div>旧</div></div>'
    document.body.append(el)
    new BootPage(el)
    expect(el.querySelectorAll('[data-dsh-boot]')).toHaveLength(1)
    expect(el.textContent).toContain('正在启动…')
    expect(el.textContent).not.toContain('旧')
  })

  it('draws the loading skeleton before any plugin state arrives', () => {
    const { el } = mount()
    expect(el.firstElementChild?.getAttribute('data-dsh-boot')).toBe('')
    expect(el.textContent).toContain('江西中软工作助手')
    expect(el.textContent).toContain('正在启动…')
  })

  it('keeps a wordmark the shell already painted', () => {
    const el = document.createElement('div')
    el.innerHTML = '<div data-dsh-boot=""><div data-dsh-boot-word>深圳中软工作助手</div></div>'
    document.body.append(el)
    new BootPage(el)
    expect(el.textContent).toContain('深圳中软工作助手')
    expect(el.textContent).not.toContain('江西中软工作助手')
  })

  it('uses the wordmark argument when the shell painted none', () => {
    const el = document.createElement('div')
    document.body.append(el)
    new BootPage(el, '龙南鼎泰工作助手')
    expect(el.textContent).toContain('龙南鼎泰工作助手')
  })

  it('keeps loading while entries are active or loading', () => {
    const { el, page } = mount()
    page.setTotal(2)
    const spinner = el.querySelector<HTMLElement>('[data-dsh-boot-spinner]')
    expect(spinner?.style.getPropertyValue('--dsh-boot-arc')).toBe('72deg')
    page.setState('a', 'active')
    expect(spinner?.style.getPropertyValue('--dsh-boot-arc')).toBe('180deg')
    page.setState('b', 'loading')
    expect(el.querySelector('[data-dsh-boot-spinner]')).toBe(spinner)
    page.setState('b', 'active')
    expect(spinner?.style.getPropertyValue('--dsh-boot-arc')).toBe('288deg')
    expect(el.textContent).toContain('正在启动…')
    expect(el.textContent).not.toContain('插件加载失败')
  })

  it('lists failed entries', () => {
    const { el, page } = mount()
    page.setState('@deepseek-ai/dsh-client-ui-layout', 'failed')
    page.setState('ok', 'active')
    page.setState('@deepseek-ai/dsh-client-ui-tool', 'failed')
    expect(el.textContent).toContain('@deepseek-ai/dsh-client-ui-layout')
    expect(el.textContent).toContain('@deepseek-ai/dsh-client-ui-tool')
    expect(el.textContent).not.toContain('ok')
    expect(el.textContent).not.toContain('正在启动…')
  })

  it('shows the complete sweep report', () => {
    const { el, page } = mount()
    const report = 'web boot: 1 entry did not activate\nx: pending (waiting for service: y)'
    page.fail(report)
    page.setState('a', 'active')
    expect(el.textContent).toContain(report)
    expect(el.textContent).not.toContain('正在启动…')
  })

  it('detaches on disposal', () => {
    const { el, page } = mount()
    page.dispose()
    expect(el.childNodes).toHaveLength(0)
  })
})
