/** Typed view of the pure helpers in `render-installer-brand.mjs`. */

export function installerSidebarLines(shortName: string): readonly [string, string]

export function resolveInstallerTenant(env?: { readonly [key: string]: string | undefined }): {
  readonly id: string
  readonly title: string
  readonly shortName: string
}
