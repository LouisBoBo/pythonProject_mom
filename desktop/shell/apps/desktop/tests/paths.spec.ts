import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { desktopHomeRoot, zrDesktopHome } from '../src/paths.ts'
import { activeTenant } from '../src/tenants/active.ts'

const local = 'C:\\Users\\example\\AppData\\Local'

it('keeps the legacy dsh-home path when the tenant segment is empty', () => {
  expect(desktopHomeRoot(local, '')).toBe(join(local, 'ZR_DSH', 'dsh-home'))
})

it('places a tenant segment under ZR_DSH', () => {
  expect(desktopHomeRoot(local, 'szzr')).toBe(join(local, 'ZR_DSH', 'szzr', 'dsh-home'))
  expect(desktopHomeRoot(local, 'szzr')).not.toBe(desktopHomeRoot(local, ''))
})

it('resolves the baked jxzr home beside LOCALAPPDATA', () => {
  expect(activeTenant.id).toBe('jxzr')
  expect(activeTenant.dataDirSegment).toBe('')
  const configured = process.env.LOCALAPPDATA
  const root = configured !== undefined && configured.trim().length > 0
    ? configured
    : join(homedir(), 'AppData', 'Local')
  expect(zrDesktopHome()).toBe(join(root, 'ZR_DSH', 'dsh-home'))
})
