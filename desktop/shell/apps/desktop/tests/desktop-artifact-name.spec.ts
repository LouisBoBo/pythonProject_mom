import { expect, it } from 'vitest'
import {
  desktopArtifactNameTemplate,
  desktopNpmPackageName,
  parseUnsignedMacDiskImageName,
  parseUnsignedWindowsInstallerName,
  resolveMomUpdateRemoteDir,
  resolvePackagingTenantId,
  windowsProgramsDirName,
} from '../scripts/desktop-artifact-name.mjs'

it('defaults blank DSH_DESKTOP_TENANT to jxzr and rejects unknown ids', () => {
  expect(resolvePackagingTenantId({})).toBe('jxzr')
  expect(resolvePackagingTenantId({ DSH_DESKTOP_TENANT: '  ' })).toBe('jxzr')
  expect(resolvePackagingTenantId({ DSH_DESKTOP_TENANT: 'JXDT' })).toBe('jxdt')
  expect(() => resolvePackagingTenantId({ DSH_DESKTOP_TENANT: 'nope' })).toThrow(/unknown tenant id "nope"/)
})

it('builds electron-builder artifact names with the tenant id', () => {
  expect(desktopArtifactNameTemplate('jxdt', '-unsigned')).toBe(
    'zr-dsh-jxdt-${version}-${os}-${arch}-unsigned.${ext}',
  )
  expect(desktopArtifactNameTemplate('jxzr', '')).toBe(
    'zr-dsh-jxzr-${version}-${os}-${arch}.${ext}',
  )
})

it('parses Windows unsigned installer names without swallowing the tenant into the version', () => {
  expect(parseUnsignedWindowsInstallerName('zr-dsh-jxdt-0.2.1-rc.2-win-x64-unsigned.exe')).toEqual({
    tenantId: 'jxdt',
    version: '0.2.1-rc.2',
  })
  expect(parseUnsignedWindowsInstallerName('zr-dsh-jxzr-0.3.5-win-x64-unsigned.exe')).toEqual({
    tenantId: 'jxzr',
    version: '0.3.5',
  })
  expect(parseUnsignedWindowsInstallerName('zr-dsh-0.3.5-win-x64-unsigned.exe')).toBeUndefined()
})

it('parses macOS unsigned DMG names for x64 and arm64 targets', () => {
  expect(parseUnsignedMacDiskImageName('zr-dsh-szzr-0.2.1-mac-x64-unsigned.dmg', 'mac-x64')).toEqual({
    tenantId: 'szzr',
    version: '0.2.1',
  })
  expect(parseUnsignedMacDiskImageName('zr-dsh-jxdt-1.0.0-mac-arm64-unsigned', 'mac-arm64')).toEqual({
    tenantId: 'jxdt',
    version: '1.0.0',
  })
  expect(parseUnsignedMacDiskImageName('zr-dsh-1.0.0-mac-x64-unsigned.dmg', 'mac-x64')).toBeUndefined()
})

it('keeps the legacy jxzr update remote and isolates szzr/jxdt', () => {
  expect(resolveMomUpdateRemoteDir('jxzr', undefined)).toBe('/www/wwwroot/dsh-mom-desktop')
  expect(resolveMomUpdateRemoteDir('jxdt', undefined)).toBe('/www/wwwroot/dsh-mom-desktop-jxdt')
  expect(resolveMomUpdateRemoteDir('szzr', undefined)).toBe('/www/wwwroot/dsh-mom-desktop-szzr')
  expect(resolveMomUpdateRemoteDir('jxdt', '/custom/feed/')).toBe('/custom/feed')
})

it('isolates Windows Programs install folders; jxzr keeps the historical name', () => {
  expect(desktopNpmPackageName('jxzr')).toBe('@deepseek-ai/dsh-desktop')
  expect(desktopNpmPackageName('jxdt')).toBe('@deepseek-ai/dsh-desktop-jxdt')
  expect(desktopNpmPackageName('szzr')).toBe('@deepseek-ai/dsh-desktop-szzr')
  expect(windowsProgramsDirName('jxzr')).toBe('@deepseek-aidsh-desktop')
  expect(windowsProgramsDirName('jxdt')).toBe('@deepseek-aidsh-desktop-jxdt')
  expect(windowsProgramsDirName('szzr')).toBe('@deepseek-aidsh-desktop-szzr')
  expect(windowsProgramsDirName('jxdt')).not.toBe(windowsProgramsDirName('jxzr'))
})
