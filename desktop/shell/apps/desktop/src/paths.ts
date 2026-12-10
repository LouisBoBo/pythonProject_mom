/** Filesystem ownership for the Electron-managed desktop installation. */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { activeTenant } from './tenants/active.ts'

/** Stable desktop installation paths under this app's own home. */
export interface DesktopPaths {
  readonly profile: string
  readonly lock: string
}

/**
 * Join the desktop data root under `%LOCALAPPDATA%\ZR_DSH`.
 * An empty segment keeps the legacy `ZR_DSH\dsh-home` path.
 * @param localAppData - `%LOCALAPPDATA%`, or the home-relative fallback.
 * @param segment - Tenant directory under `ZR_DSH`.
 */
export function desktopHomeRoot(localAppData: string, segment: string): string {
  return join(localAppData, 'ZR_DSH', ...(segment ? [segment] : []), 'dsh-home')
}

/**
 * Data root for this desktop only.
 * @returns `%LOCALAPPDATA%\ZR_DSH\dsh-home` when the baked tenant segment is empty.
 */
export function zrDesktopHome(): string {
  const local = process.env.LOCALAPPDATA
  const root = local !== undefined && local.trim().length > 0 ? local : join(homedir(), 'AppData', 'Local')
  return desktopHomeRoot(root, activeTenant.dataDirSegment)
}

/**
 * Resolve every Electron-owned path and pin the host to this app's home.
 * @param dshHome - Desktop data root. Defaults to {@link zrDesktopHome}.
 * @returns immutable desktop path set.
 */
export function resolveDesktopPaths(dshHome: string = zrDesktopHome()): DesktopPaths {
  process.env.DSH_HOME = dshHome
  return {
    profile: join(dshHome, 'profiles', 'desktop'),
    lock: join(dshHome, 'profiles', 'desktop', 'lock'),
  }
}
