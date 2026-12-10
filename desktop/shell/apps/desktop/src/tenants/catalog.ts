/** Build-time tenant list. Logo and market stay on the current production values. */

import type { TenantConfig, TenantId } from './types.ts'
import { TENANTS as sharedTenants } from './catalog.shared.mjs'

/** Same object the packaging script imports from `catalog.shared.mjs`. */
export const TENANTS = sharedTenants satisfies Readonly<Record<TenantId, TenantConfig>>
