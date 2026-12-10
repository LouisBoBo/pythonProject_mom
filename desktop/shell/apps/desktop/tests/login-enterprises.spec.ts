import { expect, it } from 'vitest'
import { DEFAULT_ENTERPRISE_KEY, LOGIN_ENTERPRISES, enterpriseCid, normalizeEnterpriseCid, normalizeEnterpriseKey } from '../src/login-enterprises.ts'

it('shows only the active tenant on the login card', () => {
  expect(LOGIN_ENTERPRISES).toEqual([{ key: 'jxzr', label: '江西中软' }])
  expect(DEFAULT_ENTERPRISE_KEY).toBe('jxzr')
})

it('keeps unknown keys on the default enterprise', () => {
  expect(normalizeEnterpriseKey('jxzr')).toBe('jxzr')
  expect(normalizeEnterpriseKey('nope')).toBe(DEFAULT_ENTERPRISE_KEY)
  expect(normalizeEnterpriseKey('qhzr')).toBe('jxzr')
  expect(normalizeEnterpriseKey('jsry')).toBe('jxzr')
})

it('rejects zero, empty, and non-decimal CIDs', () => {
  expect(normalizeEnterpriseCid('')).toBe('')
  expect(normalizeEnterpriseCid('0')).toBe('')
  expect(normalizeEnterpriseCid(' 12a ')).toBe('')
  expect(normalizeEnterpriseCid(' 8701 ')).toBe('8701')
})

it('leaves the active CID empty without an env override so login omits Enterprise', () => {
  expect(enterpriseCid('jxzr', {})).toBe('')
  expect(enterpriseCid('nope', {})).toBe('')
})

it('reads the active tenant ZR_ENTERPRISE_CID_JXZR override', () => {
  expect(enterpriseCid('jxzr', { ZR_ENTERPRISE_CID_JXZR: '1001' })).toBe('1001')
  expect(enterpriseCid('jxzr', { ZR_ENTERPRISE_CID_JXZR: ' 1001 ' })).toBe('1001')
  expect(enterpriseCid('nope', { ZR_ENTERPRISE_CID_JXZR: '1001' })).toBe('1001')
  expect(enterpriseCid('jxzr', { ZR_ENTERPRISE_CID_JXZR: '0' })).toBe('')
  expect(enterpriseCid('qhzr', { ZR_ENTERPRISE_CID_QHZR: '2002' })).toBe('')
})
