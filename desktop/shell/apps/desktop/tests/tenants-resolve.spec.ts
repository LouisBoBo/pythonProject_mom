import { expect, it } from 'vitest'
import { TENANTS } from '../src/tenants/catalog.ts'
import {
  DEFAULT_TENANT_ID,
  TENANT_ENV_KEY,
  isTenantId,
  readTenantIdFromDotEnv,
  resolveTenant,
  resolveTenantId,
} from '../src/tenants/resolve.ts'

const JXZR_MARKET_BASE = 'https://175.178.238.31:8443/dsh-plugins'
const SZZR_MARKET_BASE = 'https://175.178.238.31:8443/dsh-plugins-szzr'
const JXDT_MARKET_BASE = 'https://175.178.238.31:8443/dsh-plugins-jxdt'
const PRODUCTION_UPDATE_FEED_BASE = 'https://175.178.238.31:8443/dsh-mom-desktop/'
const SHARED_LOGIN_LOGO = 'assets/login-logo.svg'

it('defaults an empty env to jxzr', () => {
  expect(DEFAULT_TENANT_ID).toBe('jxzr')
  expect(TENANT_ENV_KEY).toBe('DSH_DESKTOP_TENANT')
  expect(resolveTenantId({})).toBe('jxzr')
  expect(resolveTenant({})).toBe(TENANTS.jxzr)
  expect(resolveTenant({ [TENANT_ENV_KEY]: '' })).toBe(TENANTS.jxzr)
  expect(resolveTenant({ [TENANT_ENV_KEY]: '   ' })).toBe(TENANTS.jxzr)
  expect(resolveTenant({ [TENANT_ENV_KEY]: 'JXZR' }).shortName).toBe('江西中软')
})

it('resolves szzr and jxdt', () => {
  expect(resolveTenant({ [TENANT_ENV_KEY]: 'szzr' })).toBe(TENANTS.szzr)
  expect(resolveTenant({ [TENANT_ENV_KEY]: ' szzr ' }).title).toBe('深圳中软工作助手')
  expect(resolveTenantId({ [TENANT_ENV_KEY]: 'JXDT' })).toBe('jxdt')
  expect(resolveTenant({ [TENANT_ENV_KEY]: 'jxdt' })).toMatchObject({
    id: 'jxdt',
    title: '江西鼎泰工作助手',
    shortName: '江西鼎泰',
    enterpriseKey: 'jxdt',
    appId: 'local.dsh.mom.desktop.jxdt',
    dataDirSegment: 'jxdt',
  })
})

it('throws on an unknown tenant id', () => {
  expect(isTenantId('jxzr')).toBe(true)
  expect(isTenantId('szzr')).toBe(true)
  expect(isTenantId('jxdt')).toBe(true)
  expect(isTenantId('jxdr')).toBe(false)
  expect(isTenantId('JXZR')).toBe(false)
  expect(isTenantId('')).toBe(false)
  expect(() => resolveTenant({ [TENANT_ENV_KEY]: 'jsry' })).toThrow(/unknown/i)
  expect(() => resolveTenantId({ [TENANT_ENV_KEY]: 'jxdr' })).toThrow(/DSH_DESKTOP_TENANT/)
})

it('catalog keys are exactly szzr, jxzr, and jxdt', () => {
  expect(Object.keys(TENANTS).sort()).toEqual(['jxdt', 'jxzr', 'szzr'])
  expect(TENANTS.szzr).toMatchObject({
    title: '深圳中软工作助手',
    shortName: '深圳中软',
    appId: 'local.dsh.mom.desktop.szzr',
    dataDirSegment: 'szzr',
  })
  expect(TENANTS.jxzr).toMatchObject({
    title: '江西中软工作助手',
    shortName: '江西中软',
    appId: 'local.dsh.mom.desktop',
  })
  expect(TENANTS.jxdt.shortName).toBe('江西鼎泰')
})

it('keeps the legacy jxzr data directory', () => {
  expect(TENANTS.jxzr.dataDirSegment).toBe('')
  expect(TENANTS.szzr.dataDirSegment).toBe('szzr')
  expect(TENANTS.jxdt.dataDirSegment).toBe('jxdt')
})

it('isolates plugin markets and update feeds per tenant, and keeps the shared logo', () => {
  expect(TENANTS.jxzr.marketBase).toBe(JXZR_MARKET_BASE)
  expect(TENANTS.szzr.marketBase).toBe(SZZR_MARKET_BASE)
  expect(TENANTS.jxdt.marketBase).toBe(JXDT_MARKET_BASE)
  expect(TENANTS.jxzr.updateFeedBase).toBe(PRODUCTION_UPDATE_FEED_BASE)
  expect(TENANTS.szzr.updateFeedBase).toBe('https://175.178.238.31:8443/dsh-mom-desktop-szzr/')
  expect(TENANTS.jxdt.updateFeedBase).toBe('https://175.178.238.31:8443/dsh-mom-desktop-jxdt/')
  expect(new Set(Object.values(TENANTS).map(row => row.loginLogo))).toEqual(new Set([SHARED_LOGIN_LOGO]))
  expect(Object.values(TENANTS).every(row => row.enterpriseCid === '' && row.enterpriseKey === row.id)).toBe(true)
})

it('reads DSH_DESKTOP_TENANT from a dotenv body', () => {
  expect(readTenantIdFromDotEnv('# DSH_DESKTOP_TENANT=szzr\n\nDSH_DESKTOP_TENANT=jxdt\n')).toBe('jxdt')
  expect(readTenantIdFromDotEnv('export DSH_DESKTOP_TENANT="szzr"\r\n')).toBe('szzr')
  expect(readTenantIdFromDotEnv("DSH_DESKTOP_TENANT='jxzr'\n")).toBe('jxzr')
  expect(readTenantIdFromDotEnv('DSH_DESKTOP_GATEWAY_ENV=dev\n')).toBeUndefined()
  expect(readTenantIdFromDotEnv('DSH_DESKTOP_TENANT=\n')).toBe('')
  expect(readTenantIdFromDotEnv('DSH_DESKTOP_TENANT= szzr \n')).toBe('szzr')
})
