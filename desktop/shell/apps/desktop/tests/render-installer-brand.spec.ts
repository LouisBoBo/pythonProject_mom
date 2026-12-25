import { expect, it } from 'vitest'
import { installerSidebarLines, resolveInstallerTenant } from '../scripts/render-installer-brand.mjs'

it('uses the Jiangxi title and the historical sidebar lines by default', () => {
  const tenant = resolveInstallerTenant({})
  expect(tenant.id).toBe('jxzr')
  expect(tenant.title).toBe('江西中软工作助手')
  expect(installerSidebarLines(tenant.shortName)).toEqual(['江西中软', '工作助手'])
})

it('uses the Shenzhen title when DSH_DESKTOP_TENANT is szzr', () => {
  const tenant = resolveInstallerTenant({ DSH_DESKTOP_TENANT: 'szzr' })
  expect(tenant.id).toBe('szzr')
  expect(tenant.title).toBe('深圳中软工作助手')
  expect(installerSidebarLines(tenant.shortName)).toEqual(['深圳中软', '工作助手'])
})

it('treats a blank tenant as jxzr and rejects an unknown id', () => {
  expect(resolveInstallerTenant({ DSH_DESKTOP_TENANT: '  ' }).id).toBe('jxzr')
  expect(resolveInstallerTenant({ DSH_DESKTOP_TENANT: 'JXZR' }).title).toBe('江西中软工作助手')
  expect(() => resolveInstallerTenant({ DSH_DESKTOP_TENANT: 'nope' })).toThrow(/unknown tenant id "nope" for DSH_DESKTOP_TENANT/)
})

it('uses the Longnan Dingtai title when DSH_DESKTOP_TENANT is jxdt', () => {
  const tenant = resolveInstallerTenant({ DSH_DESKTOP_TENANT: 'jxdt' })
  expect(tenant.id).toBe('jxdt')
  expect(tenant.title).toBe('龙南鼎泰工作助手')
  expect(installerSidebarLines(tenant.shortName)).toEqual(['龙南鼎泰', '工作助手'])
})

it('splits a shortName that already contains the assistant suffix or whitespace', () => {
  expect(installerSidebarLines('深圳中软工作助手')).toEqual(['深圳中软', '工作助手'])
  expect(installerSidebarLines('龙南 鼎泰')).toEqual(['龙南', '鼎泰'])
})
