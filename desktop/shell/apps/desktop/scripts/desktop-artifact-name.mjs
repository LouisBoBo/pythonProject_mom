/**
 * Tenant-scoped desktop installer file names.
 * Format: zr-dsh-<tenant>-<version>-<os>-<arch>[-unsigned].<ext>
 */

export const PACKAGING_TENANT_IDS = Object.freeze(['jxdt', 'jxzr', 'szzr'])

const TENANT_ALT = 'szzr|jxzr|jxdt'

/**
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env]
 * @returns {'szzr' | 'jxzr' | 'jxdt'}
 */
export function resolvePackagingTenantId(env = process.env) {
  const raw = env.DSH_DESKTOP_TENANT?.trim().toLowerCase() ?? ''
  if (raw === '') return 'jxzr'
  if (raw === 'szzr' || raw === 'jxzr' || raw === 'jxdt') return raw
  throw new Error(`unknown tenant id "${raw}" for DSH_DESKTOP_TENANT`)
}

/**
 * electron-builder `artifactName` template for one tenant.
 * @param {string} tenantId
 * @param {string} suffix - e.g. `-unsigned` or ``.
 */
export function desktopArtifactNameTemplate(tenantId, suffix) {
  if (tenantId !== 'szzr' && tenantId !== 'jxzr' && tenantId !== 'jxdt') {
    throw new Error(`unknown packaging tenant id "${tenantId}"`)
  }
  return `zr-dsh-${tenantId}-\${version}-\${os}-\${arch}${suffix}.\${ext}`
}

/**
 * @param {string} fileName - Basename of a Windows unsigned installer.
 * @returns {{ tenantId: string, version: string } | undefined}
 */
export function parseUnsignedWindowsInstallerName(fileName) {
  const match = new RegExp(`^zr-dsh-(${TENANT_ALT})-(.+)-win-x64-unsigned\\.exe$`, 'u').exec(fileName)
  if (match === null) return undefined
  return { tenantId: match[1], version: match[2] }
}

/**
 * @param {string} fileName - Basename without `.dmg`, or with `.dmg`.
 * @param {string} artifactTarget - e.g. `mac-x64` or `mac-arm64`.
 * @returns {{ tenantId: string, version: string } | undefined}
 */
export function parseUnsignedMacDiskImageName(fileName, artifactTarget) {
  const base = fileName.endsWith('.dmg') ? fileName.slice(0, -4) : fileName
  const escapedTarget = artifactTarget.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = new RegExp(
    `^zr-dsh-(${TENANT_ALT})-(.+)-${escapedTarget}-unsigned$`,
    'u',
  ).exec(base)
  if (match === null) return undefined
  return { tenantId: match[1], version: match[2] }
}

/**
 * SSH publish directory for one tenant. `jxzr` keeps the legacy path.
 * Explicit overrides always win.
 * @param {string | undefined} tenantId
 * @param {string | undefined} explicitRemoteDir
 */
export function resolveMomUpdateRemoteDir(tenantId, explicitRemoteDir) {
  const explicit = explicitRemoteDir?.trim() ?? ''
  if (explicit !== '') return explicit.replace(/\\/gu, '/').replace(/\/+$/u, '')
  if (tenantId === 'szzr' || tenantId === 'jxdt') {
    return `/www/wwwroot/dsh-mom-desktop-${tenantId}`
  }
  return '/www/wwwroot/dsh-mom-desktop'
}
