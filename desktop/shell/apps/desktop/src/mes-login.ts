/**
 * 鼎泰（jxdt）自有 MES 登录。
 *
 * ## 为什么单独一个模块，而不是改 `model-gateway.ts`
 *
 * 桌面壳原来只有一种登录：公司模型网关（`/api/sys/user/UserLogin`），
 * 而且登录拿到的 token **同时**被当成模型网关凭证使用。jxdt 要改成
 * MES 登录，若直接改网关模块，会把 jxzr / szzr 一起改掉。
 *
 * 因此这里做「按租户声明」的独立登录源：
 * - {@link MES_LOGIN_TENANTS} 只登记 jxdt，其它租户查不到 → 返回 undefined
 * - 调用方（`main.ts`）在 undefined 时走原来的公司网关，一行不变
 *
 * ## 与 MES 的契约（2026-12-25 本机实测）
 *
 * | 项 | 值 |
 * |----|----|
 * | 方法/路径 | `POST /api/SYS/User/userLogin` |
 * | Body | `{ Enterprise, UserName, Password, LoginType: '', Code: '' }` |
 * | Password | `MD5(utf8).hex[8:24)`，与设备助手 `dingtaiPasswordCipher` 一致 |
 * | 成功判据 | `data.Success === true`（HTTP 仍为 200） |
 * | Token | 响应头 `token` / `Token` / `Authorization` |
 * | 有效期 | 响应头 `TokenExpires`（`yyyy-MM-ddTHH:mm:ss.fffffffZ`） |
 * | 用户资料 | `data.Datas.CUSER_NAME` / `CDISPLAY_NAME` |
 *
 * ## 边界
 *
 * - 只做登录（鉴权），不写任何 MES 业务数据
 * - 登录拿到的 MES token **不**传给模型：jxdt 的模型在客户端设置里配置
 * - 不读插件 yaml，不存业务凭证到插件配置
 */
import { createHash } from 'node:crypto'
import { parseTokenExpires } from './model-gateway.ts'
import type { TenantId } from './tenants/types.ts'

/** 一个租户的 MES 登录参数。 */
export interface MesLoginConfig {
  /** MES 源地址，不含路径。 */
  readonly baseUrl: string
  /** 登录接口路径。 */
  readonly path: string
  /** 企业编码（MES `Enterprise` 字段）。 */
  readonly enterprise: string
}

/**
 * 哪些租户走自有 MES 登录。
 *
 * **只登记 jxdt。** 新增租户必须显式加行，未登记的租户继续走公司网关，
 * 因此 jxzr / szzr 的行为不受本模块存在与否影响。
 */
export const MES_LOGIN_TENANTS: Readonly<Partial<Record<TenantId, MesLoginConfig>>> = {
  jxdt: {
    baseUrl: 'http://192.168.20.236:6680',
    path: '/api/SYS/User/userLogin',
    enterprise: '100',
  },
}

/**
 * 查租户的 MES 登录参数。
 * @param tenantId - 当前打包租户。
 * @returns 该租户的配置；未登记（jxzr / szzr）返回 undefined，调用方沿用公司网关。
 */
export function mesLoginConfig(tenantId: TenantId): MesLoginConfig | undefined {
  return Object.hasOwn(MES_LOGIN_TENANTS, tenantId) ? MES_LOGIN_TENANTS[tenantId] : undefined
}

/** 登录卡片提交的字段。 */
export interface MesLoginInput {
  readonly username: string
  readonly password: string
}

/** 登录结果；失败项只带可展示文案，不回显密码。 */
export type MesLoginOutcome =
  | {
      readonly ok: true
      readonly token: string
      readonly expiresAt: number
      readonly username: string
      readonly displayName: string
    }
  | { readonly ok: false; readonly code: MesLoginFailureCode; readonly detail: string }

export type MesLoginFailureCode = 'empty' | 'invalid' | 'unreachable' | 'server'

/** 只依赖 `fetch` 的窄类型，测试可注入假实现。 */
export type MesLoginFetch = (
  url: string,
  init: {
    method: string
    headers: Record<string, string>
    body?: string
    signal: AbortSignal
    redirect?: 'error'
  },
) => Promise<{ ok: boolean; status: number; headers: { get(name: string): string | null }; json(): Promise<unknown> }>

const LOGIN_TIMEOUT_MS = 20_000
/** 本地会话兜底时长：服务器没给 TokenExpires 时用它，避免刚登录就要求重登。 */
const SESSION_FALLBACK_MS = 8 * 60 * 60 * 1000

/**
 * MES 前端密码密文：`MD5(utf8).hex` 取 `[8, 24)`。
 * @param plain - 卡片上输入的明文密码。
 * @returns 16 位十六进制密文。
 */
export function mesLoginPassword(plain: string): string {
  return createHash('md5').update(String(plain ?? ''), 'utf8').digest('hex').slice(8, 24)
}

function headerValue(headers: { get(name: string): string | null }, name: string): string | undefined {
  const value = headers.get(name) ?? headers.get(name.toLowerCase())
  return value === null || value === undefined ? undefined : value
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** MES 业务结果壳：优先 `data`，兼容根级（与设备助手 `dingtaiOk` 同口径）。 */
function readMesResult(payload: unknown): { Success?: unknown; Content?: unknown; Datas?: unknown } | undefined {
  if (!record(payload)) return undefined
  const data = payload.data
  if (record(data)) return data as { Success?: unknown; Content?: unknown; Datas?: unknown }
  return payload as { Success?: unknown; Content?: unknown; Datas?: unknown }
}

/**
 * 用账号密码向 MES 换 token。
 *
 * @param config - 该租户的 MES 登录参数。
 * @param input - 卡片上的账号与明文密码。
 * @param options - 注入的 fetch、时钟与超时，供测试使用。
 * @returns 成功带 token 与有效期；失败带可展示文案。
 */
export async function loginWithMes(
  config: MesLoginConfig,
  input: MesLoginInput,
  options: { fetch?: MesLoginFetch; now?: number; timeoutMs?: number } = {},
): Promise<MesLoginOutcome> {
  const username = input.username.trim()
  const password = input.password
  if (username === '' || password === '') return { ok: false, code: 'empty', detail: '请输入账号和密码' }
  if (password.length > 256) return { ok: false, code: 'invalid', detail: '用户名或密码错误' }

  const now = options.now ?? Date.now()
  const fetchImpl: MesLoginFetch = options.fetch ?? ((url, init) => fetch(url, init))
  const url = `${config.baseUrl.replace(/\/+$/u, '')}${config.path}`

  let response: Awaited<ReturnType<MesLoginFetch>>
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        Enterprise: config.enterprise,
        UserName: username,
        Password: mesLoginPassword(password),
        LoginType: '',
        Code: '',
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? LOGIN_TIMEOUT_MS),
      // 登录体含口令摘要；禁止跟随跳转，避免被带到非 MES 源。
      redirect: 'error',
    })
  } catch (error) {
    // 只记录地址与耗时，不写账号密码。
    const reason = error instanceof Error ? error.name : 'Error'
    console.error(`desktop MES login unreachable: ${url} (${reason})`)
    return { ok: false, code: 'unreachable', detail: '无法连接 MES 登录服务，请检查厂区网络或 VPN' }
  }

  if (response.status === 401) return { ok: false, code: 'invalid', detail: '用户名或密码错误' }
  if (!response.ok) return { ok: false, code: 'server', detail: 'MES 登录服务暂时不可用，请稍后再试' }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    return { ok: false, code: 'server', detail: 'MES 登录返回了无法识别的内容' }
  }
  const result = readMesResult(payload)
  if (result === undefined) return { ok: false, code: 'server', detail: 'MES 登录返回了无法识别的内容' }

  if (result.Success !== true) {
    const content = typeof result.Content === 'string' ? result.Content.trim().slice(0, 200) : ''
    return { ok: false, code: 'invalid', detail: content === '' ? '用户名或密码错误' : content }
  }

  const rawToken = headerValue(response.headers, 'token') ?? headerValue(response.headers, 'Authorization')
  const token = (rawToken ?? '').replace(/^Bearer\s+/iu, '').trim()
  if (token === '' || !/^[\x21-\x7e]+$/u.test(token)) {
    return { ok: false, code: 'server', detail: 'MES 登录没有返回有效凭证' }
  }

  const user = record(result.Datas) ? result.Datas : {}
  const name = typeof user.CUSER_NAME === 'string' && user.CUSER_NAME.trim() !== '' ? user.CUSER_NAME.trim() : username
  const displayName =
    typeof user.CDISPLAY_NAME === 'string' && user.CDISPLAY_NAME.trim() !== ''
      ? user.CDISPLAY_NAME.trim()
      : name
  const expiresAt = parseTokenExpires(headerValue(response.headers, 'TokenExpires') ?? null, now) ?? now + SESSION_FALLBACK_MS

  return { ok: true, token, expiresAt, username: name, displayName }
}
