/**
 * Resolve `DSH_DESKTOP_TENANT` from the process environment or a `.env` body.
 * A missing or blank value stays on Jiangxi Zhongruan so existing installs keep working.
 */

import { TENANTS } from './catalog.ts'
import type { TenantConfig, TenantId } from './types.ts'

export const TENANT_ENV_KEY = 'DSH_DESKTOP_TENANT'

export const DEFAULT_TENANT_ID: TenantId = 'jxzr'

const TENANT_IDS = new Set<string>(Object.keys(TENANTS))

/** String environment map. Tests pass a plain object; production passes `process.env`. */
type TenantEnv = { readonly [key: string]: string | undefined }

/**
 * @param value - candidate id, already trimmed. Comparison is case-sensitive.
 * @returns whether `value` is one of `szzr`, `jxzr`, or `jxdt`.
 */
export function isTenantId(value: string): value is TenantId {
  return TENANT_IDS.has(value)
}

/**
 * Read {@link TENANT_ENV_KEY} from a `.env` body.
 * Same line rules as `readDotEnvValue` in `model-gateway.ts`: skip blanks and comments,
 * accept an optional `export`, and strip one pair of matching quotes.
 * Does not validate the id or apply {@link DEFAULT_TENANT_ID}.
 * @param body - `.env` text.
 * @returns the raw value, or undefined when the key is absent.
 */
export function readTenantIdFromDotEnv(body: string): string | undefined {
  const pattern = new RegExp(
    `^(?:export\\s+)?${TENANT_ENV_KEY.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\s*=\\s*(.*)$`,
    'u',
  )
  for (const line of body.split(/\r?\n/u)) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const match = pattern.exec(trimmed)
    if (match === null) continue
    let value = (match[1] ?? '').trim()
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    return value
  }
  return undefined
}

/**
 * Resolve the tenant id.
 * Missing, blank, and whitespace-only values use {@link DEFAULT_TENANT_ID}.
 * Any other unknown id throws.
 * @param env - process environment or a test map.
 * @returns a known tenant id.
 */
export function resolveTenantId(env: TenantEnv = process.env): TenantId {
  const raw = (env[TENANT_ENV_KEY] ?? '').trim().toLowerCase()
  if (raw === '') return DEFAULT_TENANT_ID
  if (!isTenantId(raw)) {
    throw new Error(`unknown tenant id ${JSON.stringify(raw)} for ${TENANT_ENV_KEY}`)
  }
  return raw
}

/**
 * Resolve the catalog row for {@link resolveTenantId}.
 * @param env - process environment or a test map.
 * @returns the tenant config.
 */
export function resolveTenant(env: TenantEnv = process.env): TenantConfig {
  return TENANTS[resolveTenantId(env)]
}
