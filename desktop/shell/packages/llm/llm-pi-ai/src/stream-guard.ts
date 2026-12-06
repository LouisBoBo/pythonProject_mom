/**
 * A provider that answers a streaming request with a plain body instead of SSE.
 *
 * The company gateway reports business failures as HTTP 200 plus a JSON envelope
 * (`data.Success === false`, reason in `data.Content`). An SSE parser reads that
 * as a stream that ended before its terminal event, so the harness retries five
 * times and reports an English transport error. Rewriting the response into 4xx
 * with the server's own sentence makes the failure non-retryable and readable.
 *
 * Hard company-session rejections also notify the desktop shell over Host IPC so
 * it can return the user to the login card. Personal-provider 401s and loose
 * copy that merely mentions login must not wipe the company session.
 */

import type { FetchFunction } from '@earendil-works/pi-ai'

/** Business failures that ask the caller to come back later keep 429 semantics. */
const RETRYABLE = /限流|频率|请求过多|稍后重试|rate.?limit|too many requests/i
/**
 * Copy that means the company session token is no longer usable.
 * Requires login/token collocated with expire/invalid wording — bare「登录」alone is not enough.
 * Personal `invalid api key` answers are intentionally excluded.
 */
const SESSION_AUTH_FAILURE = /(?:登录).*(?:已)?(?:失效|过期|无效)|(?:令牌|access\s*token|session\s*token|token).*(?:无效|过期|失效|expired|invalid|revoked)|(?:无效|过期|失效|expired|invalid|revoked).*(?:令牌|token)|未授权|unauthorized|authentication\s*(?:failed|required|error|expired)/i

const EMPTY_BODY = '模型服务返回了空响应，请稍后重试'
const MAX_MESSAGE = 200

/**
 * Whether the request asked the provider to stream.
 * @param init - the fetch init pi-ai built for this call.
 * @returns true when the JSON body carries `stream: true`.
 */
export function requestsStream(init: RequestInit | undefined): boolean {
  if (typeof init?.body !== 'string') return false
  try {
    const parsed: unknown = JSON.parse(init.body)
    return typeof parsed === 'object' && parsed !== null && (parsed as { stream?: unknown }).stream === true
  } catch {
    return false
  }
}

/**
 * Whether the response promises an event stream.
 * @param response - provider response.
 * @returns true when the content type is `text/event-stream`.
 */
export function isEventStream(response: Response): boolean {
  return (response.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream')
}

/**
 * Pull the server's own explanation out of a JSON body.
 * @param text - response body.
 * @returns the business message, or undefined when the body carries none.
 */
export function readBusinessMessage(text: string): string | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const record = parsed as Record<string, unknown>
  const data = typeof record.data === 'object' && record.data !== null
    ? record.data as Record<string, unknown>
    : undefined
  const error = typeof record.error === 'object' && record.error !== null
    ? record.error as Record<string, unknown>
    : undefined
  for (const candidate of [data?.Content, data?.msg, error?.message, record.message, record.msg]) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim()
  }
  return undefined
}

/**
 * Whether an HTTP status or business sentence means the company token is dead.
 * HTTP 403 (permission) and 429 (retry) never count. Personal API-key wording never counts.
 * @param status - rewritten or original response status.
 * @param message - optional server explanation.
 */
export function isGatewayAuthFailure(status: number, message?: string): boolean {
  if (status === 401) return true
  if (status === 403 || status === 429) return false
  return message !== undefined && SESSION_AUTH_FAILURE.test(message)
}

/**
 * Company gateway FunctionResult paths (`/api/ai/...`, `/api/sys/...`).
 * Personal providers such as DeepSeek use different URLs and must not force company re-login.
 */
export function isCompanyGatewayRequest(input: RequestInfo | URL): boolean {
  try {
    const raw = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : typeof input.url === 'string'
          ? input.url
          : ''
    return /\/api\/(?:ai|sys)\//i.test(raw)
  } catch {
    return false
  }
}

/**
 * Tell the desktop shell (when this process is the Host child) that login is required again.
 */
export function notifyGatewayAuthExpired(): void {
  try {
    process.send?.({ type: 'gateway-auth-expired' })
  } catch {
    // The Host may not be under Electron IPC; chat still fails with the rewritten response.
  }
}

/**
 * Turn a plain body into the 4xx the SSE path never produced.
 * @param text - response body of a streaming request that did not stream.
 * @returns the status and message to answer with, or undefined when the body is
 *   still an SSE stream that only lacked the content type.
 */
export function plainBodyFailure(text: string): { status: number; message: string } | undefined {
  const trimmed = text.trim()
  if (trimmed.startsWith('data:')) return undefined
  if (trimmed === '') return { status: 400, message: EMPTY_BODY }
  const message = readBusinessMessage(trimmed) ?? firstLine(trimmed)
  const clipped = message.slice(0, MAX_MESSAGE)
  if (RETRYABLE.test(clipped)) return { status: 429, message: clipped }
  if (SESSION_AUTH_FAILURE.test(clipped)) return { status: 401, message: clipped }
  return { status: 400, message: clipped }
}

function firstLine(text: string): string {
  return text.split(/\r?\n/u)[0]?.trim() || text.slice(0, 40)
}

/**
 * Wrap a fetch so a streaming call answered with a plain body fails fast with
 * the server's message instead of a retried transport error.
 * @param base - fetch pi-ai would use; global fetch when omitted.
 * @returns a fetch that passes everything else through untouched.
 */
export function guardStreamResponseFetch(base?: FetchFunction): FetchFunction {
  const underlying = base ?? globalThis.fetch
  return async (input, init) => {
    const response = await underlying(input, init)
    if (response.status === 401 && isCompanyGatewayRequest(input)) {
      notifyGatewayAuthExpired()
      return response
    }
    if (!response.ok || !requestsStream(init) || isEventStream(response)) return response
    const text = await response.text()
    const failure = plainBodyFailure(text)
    if (failure === undefined) {
      const headers = new Headers(response.headers)
      headers.delete('content-length')
      return new Response(text, { status: response.status, statusText: response.statusText, headers })
    }
    // Only a rewritten 401 (session-auth copy) forces re-login; 429 copy that mentions 登录 must not.
    if (failure.status === 401) notifyGatewayAuthExpired()
    return new Response(failure.message, {
      status: failure.status,
      statusText: failure.status === 429
        ? 'Too Many Requests'
        : failure.status === 401
          ? 'Unauthorized'
          : 'Bad Request',
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    })
  }
}
