import type { TenantConfig, TenantId } from './types.ts'

/** Typed view of `catalog.shared.mjs` for the desktop TypeScript project. */
export const TENANTS: Readonly<Record<TenantId, TenantConfig>>
