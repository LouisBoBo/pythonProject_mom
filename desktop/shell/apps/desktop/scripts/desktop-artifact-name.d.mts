/** Typed view of the pure helpers in `desktop-artifact-name.mjs`. */

export const PACKAGING_TENANT_IDS: readonly string[]

export function resolvePackagingTenantId(
  env?: { readonly [key: string]: string | undefined },
): 'szzr' | 'jxzr' | 'jxdt'

export function desktopArtifactNameTemplate(tenantId: string, suffix: string): string

export function desktopNpmPackageName(tenantId: string): string

export function windowsProgramsDirName(tenantId: string): string

export function parseUnsignedWindowsInstallerName(
  fileName: string,
): { readonly tenantId: string, readonly version: string } | undefined

export function parseUnsignedMacDiskImageName(
  fileName: string,
  artifactTarget: string,
): { readonly tenantId: string, readonly version: string } | undefined

export function resolveMomUpdateRemoteDir(
  tenantId: string | undefined,
  explicitRemoteDir: string | undefined,
): string
