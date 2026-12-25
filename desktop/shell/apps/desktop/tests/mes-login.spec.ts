import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import {
  MES_LOGIN_TENANTS,
  loginWithMes,
  mesLoginConfig,
  mesLoginPassword,
  type MesLoginConfig,
  type MesLoginFetch,
} from '../src/mes-login.ts'

/**
 * 多租户隔离是本模块的第一约束：
 * 只有 jxdt 走 MES 登录，jxzr / szzr 必须继续走公司网关（返回 undefined）。
 */
it('registers MES login for jxdt only', () => {
  expect(Object.keys(MES_LOGIN_TENANTS)).toEqual(['jxdt'])
  expect(mesLoginConfig('jxdt')).toMatchObject({
    baseUrl: 'http://192.168.20.236:6680',
    path: '/api/SYS/User/userLogin',
    enterprise: '100',
  })
  expect(mesLoginConfig('jxzr')).toBeUndefined()
  expect(mesLoginConfig('szzr')).toBeUndefined()
})

/** 未登记租户不能因为「查不到」被当成空配置放行。 */
it('never falls back to another tenant config', () => {
  for (const tenant of ['jxzr', 'szzr'] as const) {
    const config = mesLoginConfig(tenant)
    expect(config).toBeUndefined()
    expect(config).not.toBe(mesLoginConfig('jxdt'))
  }
})

/**
 * 三个租户共用一套代码，隔离必须一一对应：
 * jxdt 有配置、另两个没有；且配置里不能出现任何公司网关地址。
 */
it('keeps jxdt on MES and the other two on the company gateway', () => {
  const jxdt = mesLoginConfig('jxdt')
  expect(jxdt).toBeDefined()
  expect(mesLoginConfig('jxzr')).toBeUndefined()
  expect(mesLoginConfig('szzr')).toBeUndefined()

  // jxdt 的 MES 地址是厂区内网，不能混入公司网关的 113.90.149.166
  expect(jxdt?.baseUrl).toContain('192.168.20.236')
  expect(JSON.stringify(MES_LOGIN_TENANTS)).not.toContain('113.90.149.166')
})

const config: MesLoginConfig = {
  baseUrl: 'http://mes.example:6680',
  path: '/api/SYS/User/userLogin',
  enterprise: '100',
}

type FakeResponse = {
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  json(): Promise<unknown>
}

function headers(map: Record<string, string>): { get(name: string): string | null } {
  const lower = new Map(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]))
  return { get: (name) => lower.get(name.toLowerCase()) ?? null }
}

function respond(status: number, body: unknown, headerMap: Record<string, string> = {}): FakeResponse {
  return { ok: status >= 200 && status < 300, status, headers: headers(headerMap), json: async () => body }
}

function fetchOnce(response: FakeResponse | Error): {
  impl: MesLoginFetch
  calls: Array<{ url: string; body: string | undefined; redirect: string | undefined }>
} {
  const calls: Array<{ url: string; body: string | undefined; redirect: string | undefined }> = []
  const impl: MesLoginFetch = async (url, init) => {
    calls.push({ url, body: init.body, redirect: init.redirect })
    if (response instanceof Error) throw response
    return response
  }
  return { impl, calls }
}

const okBody = {
  data: {
    Success: true,
    Content: '',
    Datas: { CUSER_NAME: 'lzh', CDISPLAY_NAME: '刘振华' },
  },
}

it('hashes the password the way the MES front end does', () => {
  // MD5(utf8).hex 的 [8,24) 段；与设备助手 dingtaiPasswordCipher 同算法
  const md5 = createHash('md5').update('test-password', 'utf8').digest('hex')
  expect(mesLoginPassword('test-password')).toBe(md5.slice(8, 24))
  expect(mesLoginPassword('test-password')).toHaveLength(16)
  expect(mesLoginPassword('test-password')).not.toBe('test-password')
})

it('posts the MES login body and reads the token from headers', async () => {
  const { impl, calls } = fetchOnce(
    respond(200, okBody, { token: 'header-token', TokenExpires: '2026-12-25T09:16:18.7340485Z' }),
  )
  const now = Date.parse('2026-12-25T01:16:18.000Z')
  const outcome = await loginWithMes(config, { username: ' lzh ', password: 'test-password' }, { fetch: impl, now })

  expect(outcome).toMatchObject({
    ok: true,
    token: 'header-token',
    username: 'lzh',
    displayName: '刘振华',
    // MES 的 TokenExpires 是 UTC 且带 7 位小数，按毫秒截断解析
    expiresAt: Date.parse('2026-12-25T09:16:18.734Z'),
  })
  expect(calls).toHaveLength(1)
  expect(calls[0]?.url).toBe('http://mes.example:6680/api/SYS/User/userLogin')
  expect(calls[0]?.redirect).toBe('error')
  expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
    Enterprise: '100',
    UserName: 'lzh',
    Password: mesLoginPassword('test-password'),
    LoginType: '',
    Code: '',
  })
  // 明文密码绝不能出现在请求体里
  expect(calls[0]?.body).not.toContain('test-password')
})

it('accepts a Bearer-prefixed authorization header as the token', async () => {
  const { impl } = fetchOnce(respond(200, okBody, { Authorization: 'Bearer abc.def.ghi' }))
  const outcome = await loginWithMes(config, { username: 'lzh', password: 'x'.repeat(8) }, { fetch: impl })
  expect(outcome).toMatchObject({ ok: true, token: 'abc.def.ghi' })
})

it('treats a business rejection as invalid and shows the server copy', async () => {
  const { impl } = fetchOnce(
    respond(200, { data: { Success: false, Content: '密码错误，请重新输入', Datas: null } }, { token: 't' }),
  )
  const outcome = await loginWithMes(config, { username: 'lzh', password: 'bad' }, { fetch: impl })
  expect(outcome).toEqual({ ok: false, code: 'invalid', detail: '密码错误，请重新输入' })
})

it('truncates oversized MES rejection copy before showing it', async () => {
  const content = `失败${'x'.repeat(250)}`
  const { impl } = fetchOnce(respond(200, { data: { Success: false, Content: content } }))
  const outcome = await loginWithMes(config, { username: 'lzh', password: 'bad' }, { fetch: impl })
  expect(outcome).toEqual({ ok: false, code: 'invalid', detail: content.slice(0, 200) })
})

it('falls back to generic copy when the rejection has no content', async () => {
  const { impl } = fetchOnce(respond(200, { data: { Success: false, Content: '' } }))
  const outcome = await loginWithMes(config, { username: 'lzh', password: 'bad' }, { fetch: impl })
  expect(outcome).toEqual({ ok: false, code: 'invalid', detail: '用户名或密码错误' })
})

it('reports a transport failure as unreachable without echoing credentials', async () => {
  const error = new Error('connect ECONNREFUSED 192.168.20.236:6680')
  const { impl } = fetchOnce(error)
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
  const outcome = await loginWithMes(config, { username: 'lzh', password: 'test-password' }, { fetch: impl })

  expect(outcome).toEqual({
    ok: false,
    code: 'unreachable',
    detail: '无法连接 MES 登录服务，请检查厂区网络或 VPN',
  })
  const logged = spy.mock.calls.flat().join(' ')
  expect(logged).not.toContain('test-password')
  expect(logged).not.toContain('lzh')
  spy.mockRestore()
})

it('rejects an empty username or password before any request', async () => {
  const { impl, calls } = fetchOnce(respond(200, okBody, { token: 't' }))
  expect(await loginWithMes(config, { username: '   ', password: 'x' }, { fetch: impl })).toEqual({
    ok: false,
    code: 'empty',
    detail: '请输入账号和密码',
  })
  expect(await loginWithMes(config, { username: 'lzh', password: '' }, { fetch: impl })).toEqual({
    ok: false,
    code: 'empty',
    detail: '请输入账号和密码',
  })
  expect(calls).toHaveLength(0)
})

it('fails when the response carries no usable token', async () => {
  const { impl } = fetchOnce(respond(200, okBody))
  const outcome = await loginWithMes(config, { username: 'lzh', password: 'x'.repeat(8) }, { fetch: impl })
  expect(outcome).toEqual({ ok: false, code: 'server', detail: 'MES 登录没有返回有效凭证' })
})

it('maps HTTP failures to server errors', async () => {
  const { impl } = fetchOnce(respond(500, {}))
  expect(await loginWithMes(config, { username: 'lzh', password: 'x'.repeat(8) }, { fetch: impl })).toEqual({
    ok: false,
    code: 'server',
    detail: 'MES 登录服务暂时不可用，请稍后再试',
  })
  const { impl: unauthorized } = fetchOnce(respond(401, {}))
  expect(await loginWithMes(config, { username: 'lzh', password: 'x'.repeat(8) }, { fetch: unauthorized })).toEqual({
    ok: false,
    code: 'invalid',
    detail: '用户名或密码错误',
  })
})

it('keeps a local session window when the server sends no expiry', async () => {
  const { impl } = fetchOnce(respond(200, okBody, { token: 't' }))
  const now = Date.parse('2026-12-25T01:00:00.000Z')
  const outcome = await loginWithMes(config, { username: 'lzh', password: 'x'.repeat(8) }, { fetch: impl, now })
  expect(outcome.ok).toBe(true)
  if (outcome.ok) expect(outcome.expiresAt).toBe(now + 8 * 60 * 60 * 1000)
})

it('never writes business data back to MES: login is the only call', async () => {
  const { impl, calls } = fetchOnce(respond(200, okBody, { token: 't' }))
  await loginWithMes(config, { username: 'lzh', password: 'x'.repeat(8) }, { fetch: impl })
  expect(calls).toHaveLength(1)
  expect(calls[0]?.url.endsWith('/api/SYS/User/userLogin')).toBe(true)
})
