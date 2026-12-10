/** Enterprise shown on the local login card. One package, one company. */
import { activeTenant } from './tenants/active.ts'

export const LOGIN_ENTERPRISES = [
  { key: activeTenant.enterpriseKey, label: activeTenant.shortName },
] as const

export type LoginEnterpriseKey = typeof activeTenant.enterpriseKey

export const DEFAULT_ENTERPRISE_KEY: LoginEnterpriseKey = activeTenant.enterpriseKey

/**
 * Built-in enterprise CID (decimal) the active tenant signs in as.
 * Empty means the server value has not been baked into the build yet.
 * Runtime override: `ZR_ENTERPRISE_CID_<KEY>`.
 */
const ENTERPRISE_CIDS: Readonly<Record<LoginEnterpriseKey, string>> = {
  [activeTenant.enterpriseKey]: activeTenant.enterpriseCid,
}

const ENTERPRISE_CID_ENV: Readonly<Record<LoginEnterpriseKey, string>> = {
  [activeTenant.enterpriseKey]: `ZR_ENTERPRISE_CID_${activeTenant.enterpriseKey.toUpperCase()}`,
}

export function normalizeEnterpriseKey(key: string): LoginEnterpriseKey {
  if (key === activeTenant.enterpriseKey) return activeTenant.enterpriseKey
  return DEFAULT_ENTERPRISE_KEY
}

/**
 * Accept only a positive decimal enterprise CID the server can write into JWT.
 * @param raw - configured or environment value.
 * @returns the trimmed digits, or empty when absent/invalid.
 */
export function normalizeEnterpriseCid(raw: string | undefined): string {
  const value = raw?.trim() ?? ''
  return /^[1-9]\d*$/u.test(value) ? value : ''
}

/**
 * String environment map. This file is also typechecked by the client build,
 * which does not load `@types/node`, so the map stays structural.
 */
type EnterpriseEnv = { readonly [key: string]: string | undefined }

/**
 * Resolve the enterprise CID for a login-card key.
 * Environment overrides win so ops can stamp CIDs without a rebuild.
 * Unknown keys normalize to the active tenant before lookup.
 * @param key - card enterprise key.
 * @param env - process environment.
 * @returns the decimal CID, or empty while unmapped.
 */
export function enterpriseCid(key: string, env: EnterpriseEnv = process.env): string {
  const normalized = normalizeEnterpriseKey(key)
  const fromEnv = normalizeEnterpriseCid(env[ENTERPRISE_CID_ENV[normalized]])
  if (fromEnv !== '') return fromEnv
  return normalizeEnterpriseCid(ENTERPRISE_CIDS[normalized])
}
