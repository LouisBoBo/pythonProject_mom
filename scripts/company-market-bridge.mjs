/**
 * Convert company plugins.json → DSH market index format 1, and serve it.
 * Catalog: https://175.178.238.31:8443/dsh-plugins/plugins.json
 * npm:     https://175.178.238.31:8443/dsh-plugins/npm/
 *
 * The market files are served by the gateway's own TLS entry. When that entry
 * resets the connection, the same path is read from port 80 and kept only when
 * the body is a package document, not whatever other site is bound there.
 *
 * This bridge only adapts market metadata. Plugin behavior/UI fixes belong in
 * each plugin's own repository — do not patch plugin code from this repo.
 */
import { lookup as dnsLookup } from 'node:dns/promises'
import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { Readable } from 'node:stream'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const MARKET_BASE = (process.env.ZR_DSH_MARKET_BASE ?? 'https://175.178.238.31:8443/dsh-plugins').replace(/\/?$/, '/')
const CATALOG = process.env.ZR_DSH_MARKET_CATALOG ?? `${MARKET_BASE}plugins.json`
const NPM = (process.env.ZR_DSH_MARKET_NPM ?? `${MARKET_BASE}npm/`).replace(/\/?$/, '/')
const PUBLIC_NPM = (process.env.ZR_DSH_MARKET_PUBLIC_NPM ?? 'https://registry.npmmirror.com/').replace(/\/?$/, '/')
const HOST = process.env.ZR_DSH_MARKET_HOST ?? '127.0.0.1'
const PORT = Number(process.env.ZR_DSH_MARKET_PORT ?? '13090')
/** Registry the desktop installer asks. Company packages stay on NPM; every other dependency is fetched from PUBLIC_NPM. */
const LOCAL_NPM = `http://${HOST}:${PORT}/npm/`
const OUT = process.env.ZR_DSH_MARKET_OUT
  ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'var', 'company-market', 'index.json')
const DEFAULT_UPSTREAM_TIMEOUT_MS = 15_000
const DEFAULT_PACKUMENT_TTL_MS = 120_000
const DEFAULT_PACKUMENT_CACHE_ENTRIES = 256
const UPSTREAM_TIMEOUT_MS = upstreamTimeoutMs(process.env.ZR_DSH_MARKET_FETCH_TIMEOUT_MS)
const PACKUMENT_TTL_MS = Number(process.env.ZR_DSH_MARKET_PACKUMENT_TTL_MS ?? DEFAULT_PACKUMENT_TTL_MS)
const PACKUMENT_CACHE_ENTRIES = Number(process.env.ZR_DSH_MARKET_PACKUMENT_CACHE_ENTRIES ?? DEFAULT_PACKUMENT_CACHE_ENTRIES)

/**
 * Bound one upstream registry fetch so a hung mirror cannot pin the installer for minutes.
 * @param {string | undefined} raw
 * @returns {number}
 */
export function upstreamTimeoutMs(raw) {
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_UPSTREAM_TIMEOUT_MS
  return Math.floor(value)
}

/**
 * Packument metadata may be cached. Tarball paths under `/-/` must stay live.
 * @param {string} path
 * @returns {boolean}
 */
export function isPackumentCachePath(path) {
  if (!path.startsWith('/npm/')) return false
  if (path.includes('/-/')) return false
  return path.length > '/npm/'.length
}

/**
 * Short-lived in-memory cache for rewritten packument bodies during one install storm.
 * @param {{ ttlMs?: number, maxEntries?: number }} [options]
 */
export function createNpmResponseCache(options = {}) {
  const ttlMs = options.ttlMs ?? DEFAULT_PACKUMENT_TTL_MS
  const maxEntries = options.maxEntries ?? DEFAULT_PACKUMENT_CACHE_ENTRIES
  /** @type {Map<string, { at: number, status: number, contentType: string, body: Buffer }>} */
  const entries = new Map()
  return {
    get(path, now = Date.now()) {
      const hit = entries.get(path)
      if (hit === undefined) return undefined
      if (now - hit.at >= ttlMs) {
        entries.delete(path)
        return undefined
      }
      // Refresh insertion order so hot packuments survive eviction.
      entries.delete(path)
      entries.set(path, hit)
      return { status: hit.status, contentType: hit.contentType, body: hit.body }
    },
    set(path, value, now = Date.now()) {
      if (entries.has(path)) entries.delete(path)
      entries.set(path, {
        at: now,
        status: value.status,
        contentType: value.contentType,
        body: Buffer.from(value.body),
      })
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        entries.delete(oldest)
      }
    },
  }
}

const npmResponseCache = createNpmResponseCache({
  ttlMs: Number.isFinite(PACKUMENT_TTL_MS) && PACKUMENT_TTL_MS > 0 ? PACKUMENT_TTL_MS : DEFAULT_PACKUMENT_TTL_MS,
  maxEntries: Number.isFinite(PACKUMENT_CACHE_ENTRIES) && PACKUMENT_CACHE_ENTRIES > 0
    ? Math.floor(PACKUMENT_CACHE_ENTRIES)
    : DEFAULT_PACKUMENT_CACHE_ENTRIES,
})

function upstreamSignal(timeoutMs = UPSTREAM_TIMEOUT_MS) {
  return AbortSignal.timeout(timeoutMs)
}

async function fetchJson(url) {
  const res = await fetchCompanyFirst(url, 'application/json')
  if (!res.ok) throw new Error(`${url} → ${res.status}`)
  return res.json()
}

async function fetchCompanyFirst(url, accept) {
  try {
    const res = await fetch(url, {
      headers: { accept, 'accept-encoding': 'identity' },
      redirect: 'error',
      signal: upstreamSignal(),
    })
    if (res.status < 500) return res
    await res.body?.cancel()
  } catch (error) {
    if (!transientNetworkError(error) && !(error instanceof Error && error.name === 'TimeoutError')) throw error
  }
  const fallback = companyHttpFallback(url)
  if (fallback === undefined) throw new Error(`${url} → company registry failed`)
  const res = await fetch(fallback, {
    headers: { accept, 'accept-encoding': 'identity' },
    redirect: 'error',
    signal: upstreamSignal(),
  })
  const body = Buffer.from(await res.arrayBuffer())
  if (!companyDocument(res.headers.get('content-type'), body)) {
    throw new Error('company http fallback was not a package document')
  }
  return new Response(body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') ?? 'application/json' },
  })
}

function publishSeconds(iso) {
  if (typeof iso !== 'string') return Math.floor(Date.now() / 1000)
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return Math.floor(Date.now() / 1000)
  return Math.floor(ms / 1000)
}

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/iu

function assertHttpUrl(value, label) {
  let url
  try { url = new URL(value) } catch { throw new Error(`${label} is not an absolute URL`) }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${label} must use http or https`)
  }
  if (url.username || url.password) throw new Error(`${label} must not carry credentials`)
  return url
}

/** Registry URL for one package name. Rejects path segments that leave the registry. */
export function packageRegistryUrl(registry, name) {
  if (typeof name !== 'string' || !PACKAGE_NAME.test(name)) {
    throw new Error('invalid package name')
  }
  const base = assertHttpUrl(registry, 'npm registry')
  const encoded = name.split('/').map(part => encodeURIComponent(part)).join('%2F')
  const url = new URL(encoded, base.href.endsWith('/') ? base.href : `${base.href}/`)
  if (url.origin !== base.origin) throw new Error('package URL left the registry')
  return url.href
}

/**
 * Where one installer request under `/npm/` is fetched.
 * `@zhongruan` packages stay on the company registry. Everything else goes to the public registry,
 * because a market install passes this bridge as pnpm's only `--registry`.
 * @param {string} requestPath pathname beginning with `/npm/`, still percent-encoded
 * @param {string} companyRegistry
 * @param {string} publicRegistry
 * @returns {string} absolute upstream URL
 */
export function npmProxyTarget(requestPath, companyRegistry = NPM, publicRegistry = PUBLIC_NPM) {
  if (!requestPath.startsWith('/npm/')) throw new Error('rejected npm path')
  const suffix = requestPath.slice('/npm/'.length)
  if (suffix === '' || suffix.includes('\\') || suffix.startsWith('/') || suffix.includes('\0')) {
    throw new Error('rejected npm path')
  }
  let decoded
  try { decoded = decodeURIComponent(suffix) } catch { throw new Error('rejected npm path') }
  if (decoded.includes('\\') || decoded.startsWith('/') || decoded.includes('\0')) throw new Error('rejected npm path')
  // Guard against `.` / `..` / empty path segments (URL-encoded or literal).
  const segmentBad = seg => seg === '.' || seg === '..' || seg === ''
  for (const seg of suffix.split('/')) if (segmentBad(seg)) throw new Error('rejected npm path')
  for (const seg of decoded.split('/')) if (segmentBad(seg)) throw new Error('rejected npm path')
  const base = decoded.startsWith('@zhongruan/') ? companyRegistry : publicRegistry
  const root = new URL(base.endsWith('/') ? base : `${base}/`)
  const target = new URL(suffix, root)
  if (target.origin !== root.origin || !target.pathname.startsWith(root.pathname)) {
    throw new Error('rejected npm path')
  }
  return target.href
}

/**
 * Only `@zhongruan/*` must be proxied through this process (company TLS + HTTP fallback).
 * Everything else is redirected to the public registry so pnpm talks to npmmirror directly.
 * @param {string} requestPath
 * @returns {boolean}
 */
export function shouldProxyNpmPath(requestPath) {
  if (!requestPath.startsWith('/npm/')) return false
  let decoded
  try { decoded = decodeURIComponent(requestPath.slice('/npm/'.length)) } catch { return false }
  return decoded.startsWith('@zhongruan/')
}

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE',
  'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
])

/**
 * Whether a fetch failed before an HTTP answer, the way the company TLS port resets.
 * @param {unknown} error
 * @returns {boolean}
 */
export function transientNetworkError(error) {
  const cause = error instanceof Error && 'cause' in error ? error.cause : undefined
  const code = (cause && typeof cause === 'object' && 'code' in cause && cause.code)
    || (error instanceof Error && 'code' in error && error.code)
    || ''
  if (TRANSIENT_NETWORK_CODES.has(String(code))) return true
  const message = error instanceof Error ? error.message : String(error)
  return message === 'fetch failed' || message.includes('socket hang up')
}

/**
 * The plain-HTTP copy of one company URL.
 * The TLS entry is the one the catalog publishes. Port 80 is the same path on
 * the same host, used only after that entry fails.
 * @param {string} url
 * @returns {string | undefined}
 */
export function companyHttpFallback(url) {
  let parsed
  try { parsed = new URL(url) } catch { return undefined }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined
  parsed.protocol = 'http:'
  parsed.port = ''
  return parsed.href
}

/**
 * Whether a port-80 answer is a package document rather than another site's page.
 * @param {string | null} contentType
 * @param {Buffer | Uint8Array} body
 * @returns {boolean}
 */
export function companyDocument(contentType, body) {
  const type = String(contentType ?? '').toLowerCase()
  if (type.includes('text/html')) return false
  const bytes = Buffer.from(body)
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return true
  let parsed
  try { parsed = JSON.parse(bytes.toString('utf8')) } catch { return false }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return false
  if (typeof parsed.name === 'string') return true
  if (parsed.versions !== null && typeof parsed.versions === 'object') return true
  if (Array.isArray(parsed.plugins)) return true
  return false
}

/**
 * A company tarball URL rewritten onto the local bridge, so pnpm does not
 * download it from the TLS port that resets.
 * @param {string} tarball
 * @param {string} localNpm
 * @param {readonly string[]} bases company registry URLs, with or without a trailing slash
 * @returns {string | undefined}
 */
export function localTarballUrl(tarball, localNpm, bases) {
  let url
  try { url = new URL(tarball) } catch { return undefined }
  const local = new URL(localNpm.endsWith('/') ? localNpm : `${localNpm}/`)
  for (const base of bases) {
    const root = new URL(base.endsWith('/') ? base : `${base}/`)
    if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) continue
    const rewritten = new URL(url.pathname.slice(root.pathname.length), local)
    // A path like `npm///other-host/...` is protocol-relative and would leave the bridge.
    if (rewritten.origin !== local.origin || !rewritten.pathname.startsWith(local.pathname)) return undefined
    return rewritten.href
  }
  return undefined
}

/**
 * Point every version's tarball at the local bridge.
 * @param {object} packument
 * @param {string} localNpm
 * @param {readonly string[]} bases
 * @returns {object}
 */
export function rewritePackumentTarballs(packument, localNpm, bases) {
  const versions = packument?.versions
  if (versions === null || typeof versions !== 'object') return packument
  // The bridge is also the profile's default registry, so public packuments must
  // keep the tarball URL pnpm already locked. Only a company package is rewritten.
  const company = typeof packument.name === 'string' && packument.name.startsWith('@zhongruan/')
  if (!company) return packument
  for (const version of Object.values(versions)) {
    const dist = version?.dist
    if (dist === null || typeof dist !== 'object' || typeof dist.tarball !== 'string') continue
    const local = localTarballUrl(dist.tarball, localNpm, bases)
    // A company packument must not send pnpm to another host. Drop the URL instead.
    if (local !== undefined) dist.tarball = local
    else delete dist.tarball
  }
  return packument
}

function companyRegistryBases(companyRegistry = NPM) {
  const bases = [companyRegistry]
  const http = companyHttpFallback(companyRegistry)
  if (http !== undefined) bases.push(http)
  return bases
}

/** Decide whether a hostname resolves to a private, loopback, or otherwise blocked address.
 *  WhatWG URL passes us the canonicalised hostname (e.g. [::ffff:127.0.0.1] → [::ffff:7f00:1]),
 *  so the IPv4-mapped branch must read the packed 32-bit value after `::ffff:` as hex,
 *  not re-match the original dotted-decimal form. */
function blockedRedirectHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  if (host === '::1' || host === '0.0.0.0') return true
  if (host.includes(':')) {
    if (host === '::1') return true
    if (host.startsWith('fe80:')) return true
    if (host.startsWith('fc') || host.startsWith('fd')) return true
    // IPv4-mapped ::ffff:XXXX:XXXX — unpack the trailing 32-bit hex into an IPv4
    if (host.startsWith('::ffff:')) {
      const tail = host.slice('::ffff:'.length)
      const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail)
      if (hexMatch) {
        const hi = parseInt(hexMatch[1], 16)
        const lo = parseInt(hexMatch[2], 16)
        return isPrivateIpv4Bits((hi << 16) | lo)
      }
      // Fallback: dotted-decimal form (some parsers keep it)
      const dots = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tail)
      if (dots) return isPrivateIpv4Bits(
        (Number(dots[1]) << 24) | (Number(dots[2]) << 16) | (Number(dots[3]) << 8) | Number(dots[4]),
      )
    }
    return false
  }
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (match === null) return false
  const parts = match.slice(1).map(Number)
  if (parts.some(part => part > 255)) return true
  const packed = (parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]
  return isPrivateIpv4Bits(packed)
}

/** Check packed 32-bit IPv4 integer against all private / loopback / reserved ranges. */
function isPrivateIpv4Bits(packed) {
  const a = (packed >>> 24) & 0xff
  const b = (packed >>> 16) & 0xff
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a >= 224) return true // multicast 224.0.0.0/4 + reserved 240.0.0.0/4
  return false
}

/** Redirect target an installer may follow. Private, loopback, and non-http locations are rejected. */
export function publicRedirectUrl(location, current) {
  const url = new URL(location, current)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('rejected redirect')
  if (url.username || url.password) throw new Error('rejected redirect')
  if (blockedRedirectHost(url.hostname)) throw new Error('rejected redirect')
  return url.href
}

function defaultDnsLookup(hostname) {
  return dnsLookup(hostname, { all: true, verbatim: true })
}

/**
 * Reject a redirect whose name resolves to a private, loopback, or metadata address.
 * The hostname string check cannot see that. Lookup failure also rejects: a name
 * we cannot resolve is not followed. The first request to the configured registry
 * is not passed through here, so an operator-chosen internal registry still works.
 * @param {string} hostname URL hostname, brackets allowed
 * @param {(host: string) => Promise<Array<{ address?: string }> | { address?: string }>} lookup
 * @returns {Promise<string[]>} public addresses the follow-up connection must use
 */
export async function assertResolvedHostPublic(hostname, lookup = defaultDnsLookup) {
  const host = hostname.replace(/^\[|\]$/g, '')
  let records
  try {
    records = await lookup(host)
  } catch {
    throw new Error('rejected redirect')
  }
  const list = Array.isArray(records) ? records : [records]
  if (list.length === 0) throw new Error('rejected redirect')
  const addresses = []
  for (const record of list) {
    const address = typeof record === 'string' ? record : record?.address
    if (typeof address !== 'string' || address === '' || blockedRedirectHost(address)) {
      throw new Error('rejected redirect')
    }
    addresses.push(address)
  }
  return addresses
}

/**
 * DNS lookup that returns only addresses already accepted by {@link assertResolvedHostPublic}.
 * The follow-up request uses this so a name cannot be rebound to a private address
 * between the check and the connection.
 * @param {readonly string[]} addresses
 */
export function pinnedDnsLookup(addresses) {
  const records = addresses.map((address) => ({
    address,
    family: address.includes(':') ? 6 : 4,
  }))
  if (records.length === 0) throw new Error('rejected redirect')
  return function lookup(_hostname, options, callback) {
    let settings = options
    let done = callback
    if (typeof settings === 'function') {
      done = settings
      settings = {}
    }
    if (typeof done !== 'function') throw new Error('rejected redirect')
    const family = settings && (settings.family === 4 || settings.family === 6) ? settings.family : 0
    const chosen = family === 0 ? records : records.filter((record) => record.family === family)
    if (chosen.length === 0) {
      done(Object.assign(new Error('rejected redirect'), { code: 'ENOTFOUND' }))
      return
    }
    if (settings && settings.all) {
      done(null, chosen)
      return
    }
    done(null, chosen[0].address, chosen[0].family)
  }
}

function fetchPinned(target, accept, addresses, signal = upstreamSignal()) {
  const url = new URL(target)
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest
  const lookup = pinnedDnsLookup(addresses)
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('upstream aborted'))
      return
    }
    const req = request(url, {
      method: 'GET',
      headers: { accept, 'accept-encoding': 'identity' },
      lookup,
      signal,
    }, (incoming) => {
      const headers = new Headers()
      for (const [key, value] of Object.entries(incoming.headers)) {
        if (value === undefined) continue
        const items = Array.isArray(value) ? value : [value]
        for (const item of items) headers.append(key, item)
      }
      resolve(new Response(Readable.toWeb(incoming), {
        status: incoming.statusCode ?? 502,
        headers,
      }))
    })
    req.on('error', reject)
  })
}

/** String checks first, then DNS. Literal private addresses never hit the resolver. */
export async function publicRedirectTarget(location, current, lookup = defaultDnsLookup) {
  const href = publicRedirectUrl(location, current)
  await assertResolvedHostPublic(new URL(href).hostname, lookup)
  return href
}

async function fetchPublicHops(target, accept) {
  let current = target
  /** @type {string[] | undefined} */
  let pin
  for (let hop = 0; hop < 5; hop += 1) {
    // The configured registry is fetched as given, including an operator-chosen
    // internal host. A redirect is connected only to the addresses just checked.
    const signal = upstreamSignal()
    const upstream = pin === undefined
      ? await fetch(current, { headers: { accept }, redirect: 'manual', signal })
      : await fetchPinned(current, accept, pin, signal)
    if (upstream.status < 300 || upstream.status >= 400) return upstream
    const location = upstream.headers.get('location')
    await upstream.body?.cancel()
    if (!location) return upstream
    const next = new URL(publicRedirectUrl(location, current))
    pin = await assertResolvedHostPublic(next.hostname)
    current = next.href
  }
  throw new Error('rejected redirect')
}

function retryableUpstream(error) {
  return transientNetworkError(error)
    || (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
}

async function fetchPublicOnce(target, accept) {
  const companyOrigin = new URL(NPM).origin
  let targetOrigin = ''
  try { targetOrigin = new URL(target).origin } catch { /* handled by the hop fetch */ }
  const canFallBack = targetOrigin === companyOrigin && companyHttpFallback(target) !== undefined
  try {
    const upstream = await fetchPublicHops(target, accept)
    if (!canFallBack || upstream.status < 500) return upstream
    await upstream.body?.cancel()
  } catch (error) {
    if (!canFallBack || !retryableUpstream(error)) throw error
  }
  const fallback = companyHttpFallback(target)
  const upstream = await fetchPublicHops(fallback, accept)
  const body = Buffer.from(await upstream.arrayBuffer())
  if (!companyDocument(upstream.headers.get('content-type'), body)) {
    throw new Error('company http fallback was not a package document')
  }
  return new Response(body, {
    status: upstream.status,
    headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream' },
  })
}

/** One quick retry after a transient public-registry failure, before answering 502 to pnpm. */
async function fetchPublic(target, accept) {
  try {
    return await fetchPublicOnce(target, accept)
  } catch (error) {
    if (!retryableUpstream(error)) throw error
    return fetchPublicOnce(target, accept)
  }
}

/** http(s) link safe to publish, or undefined when the catalog value is not one. */
export function publicHttpUrl(value) {
  if (typeof value !== 'string' || value.length === 0) return undefined
  try {
    const url = assertHttpUrl(value, 'link')
    return url.href
  } catch {
    return undefined
  }
}

function titleFromName(name) {
  const short = name.includes('/') ? name.split('/').pop() : name
  return short.replace(/^dsh-/, '').replace(/-/g, ' ')
}

/** Drop a version that was written into a title or description. The card already prints the package version on its own line. */
export function withoutTrailingVersion(value) {
  return String(value).replace(/ · \d+\.\d+\.\d+$/u, '')
}

async function packageMeta(name) {
  return fetchJson(packageRegistryUrl(NPM, name))
}

async function buildIndex() {
  const catalog = await fetchJson(CATALOG)
  const categories = {}
  for (const [id, title] of Object.entries(catalog.categories ?? {})) {
    categories[id] = {
      title: typeof title === 'string' ? { en: title, zh: title } : {
        en: title.en ?? id,
        zh: title.zh ?? title.en ?? id,
      },
    }
  }
  if (Object.keys(categories).length === 0) {
    categories.tools = { title: { en: 'Tools', zh: '工具与能力' } }
  }

  const plugins = []
  for (const row of catalog.plugins ?? []) {
    const name = row.npm ?? row.name
    if (typeof name !== 'string' || name.length === 0) continue
    let meta
    try { meta = await packageMeta(name) } catch (error) {
      console.warn(`skip ${name}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    const version = row.version ?? meta['dist-tags']?.latest
    const manifest = meta.versions?.[version]
    if (!manifest) {
      console.warn(`skip ${name}: version ${version} missing on npm`)
      continue
    }
    const enginesDsh = manifest.engines?.dsh
      ?? manifest.peerDependencies?.['@deepseek-ai/dsh']
      ?? '*'
    const desc = row.description ?? {}
    const description = {
      en: withoutTrailingVersion(typeof desc === 'string' ? desc : (desc.en ?? manifest.description ?? name)),
      zh: withoutTrailingVersion(typeof desc === 'string' ? desc : (desc.zh ?? desc.en ?? manifest.description ?? name)),
    }
    const title = {
      en: titleFromName(name),
      zh: titleFromName(name),
    }
    if (manifest.dshMarket) {
      if (manifest.dshMarket.en) title.en = withoutTrailingVersion(manifest.dshMarket.en).slice(0, 80)
      if (manifest.dshMarket.zh) title.zh = withoutTrailingVersion(manifest.dshMarket.zh).slice(0, 80)
    }
    const page = publicHttpUrl(row.url)
    const source = typeof row.url === 'string' ? publicHttpUrl(row.url.replace(/\.git$/, '')) : undefined
    plugins.push({
      name,
      title,
      description,
      author: typeof row.owner === 'string' && row.owner.trim() ? row.owner.trim() : '中软',
      homepage: page,
      repository: source !== undefined && row.url.includes('github.com') ? { url: source } : undefined,
      metadata: {
        category: typeof row.category === 'string' && categories[row.category] ? row.category : 'tools',
        keywords: Array.isArray(manifest.keywords) ? manifest.keywords.map(String) : ['dsh-plugin'],
      },
      'dist-tags': { latest: version },
      versions: [{
        version,
        publishTimestamp: publishSeconds(meta.time?.[version] ?? row.added),
        source: { type: 'npm', registry: LOCAL_NPM },
        engines: { dsh: enginesDsh },
      }],
    })
  }

  const titleZh = (process.env.ZR_DSH_MARKET_TITLE_ZH ?? '').trim() || '中软 DSH 插件市场'
  const titleEn = (process.env.ZR_DSH_MARKET_TITLE_EN ?? '').trim() || 'Zhongruan DSH Plugins'
  const descZh = (process.env.ZR_DSH_MARKET_DESC_ZH ?? '').trim() || '江西中软工作助手公司插件市场'
  const descEn = (process.env.ZR_DSH_MARKET_DESC_EN ?? '').trim() || 'Company plugin market for 江西中软工作助手'
  return {
    format: 1,
    title: { en: titleEn, zh: titleZh },
    description: {
      en: descEn,
      zh: descZh,
    },
    metadata: { categories },
    plugins,
  }
}

let cache = { at: 0, body: '' }
let refreshing = null
const TTL_MS = 5 * 60_000

function rememberIndex(body) {
  cache = { at: Date.now(), body }
}

function loadStoredIndex() {
  try {
    const body = readFileSync(OUT, 'utf8')
    const parsed = JSON.parse(body)
    if (parsed?.format === 1 && Array.isArray(parsed.plugins)) rememberIndex(body.endsWith('\n') ? body : `${body}\n`)
  } catch {
    // The first launch has no saved index yet.
  }
}

async function refreshIndex() {
  if (refreshing) return refreshing
  refreshing = (async () => {
    try {
      const index = await buildIndex()
      const body = `${JSON.stringify(index, null, 2)}\n`
      rememberIndex(body)
      mkdirSync(dirname(OUT), { recursive: true })
      writeFileSync(OUT, body)
      console.log(`index plugins=${index.plugins.length} → ${OUT}`)
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

async function indexBody() {
  if (cache.body && Date.now() - cache.at < TTL_MS) return cache.body
  if (cache.body) {
    void refreshIndex()
    return cache.body
  }
  await refreshIndex()
  if (!cache.body) throw new Error('market index is unavailable')
  return cache.body
}

const invokedDirectly = process.argv[1] !== undefined
  && pathToFileURL(process.argv[1]).href === import.meta.url

if (invokedDirectly && process.argv.includes('--once')) {
  await indexBody()
  process.exit(0)
}

if (invokedDirectly) {
  const server = createServer(async (req, res) => {
  try {
    const path = (req.url ?? '/').split('?')[0]
    if (req.method === 'GET' && (path === '/' || path === '/index.json')) {
      const body = await indexBody()
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
      })
      res.end(body)
      return
    }
    if (req.method === 'GET' && path === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, catalog: CATALOG, npm: NPM, publicNpm: PUBLIC_NPM, installRegistry: LOCAL_NPM }))
      return
    }
    if (req.method === 'GET' && path.startsWith('/npm/')) {
      const target = npmProxyTarget(path)
      // Public packages: send pnpm straight to npmmirror. Proxying them here doubles latency
      // and turns a slow mirror into 502 storms under concurrent resolve.
      if (!shouldProxyNpmPath(path)) {
        res.writeHead(302, {
          location: target,
          'cache-control': 'public, max-age=60',
          'access-control-allow-origin': '*',
        })
        res.end()
        return
      }
      if (isPackumentCachePath(path)) {
        const hit = npmResponseCache.get(path)
        if (hit !== undefined) {
          res.writeHead(hit.status, {
            'content-type': hit.contentType,
            'cache-control': 'public, max-age=60',
            'content-length': String(hit.body.length),
            'x-company-market-cache': 'hit',
          })
          res.end(hit.body)
          return
        }
      }
      const upstream = await fetchPublic(target, req.headers.accept ?? '*/*')
      const type = upstream.headers.get('content-type') ?? 'application/octet-stream'
      let body = Buffer.from(await upstream.arrayBuffer())
      let contentType = type
      if (upstream.ok && type.includes('json') && !path.includes('/-/')) {
        try {
          const packument = JSON.parse(body.toString('utf8'))
          rewritePackumentTarballs(packument, LOCAL_NPM, companyRegistryBases())
          body = Buffer.from(JSON.stringify(packument))
          contentType = 'application/json; charset=utf-8'
        } catch {
          // A non-packument JSON body is forwarded as the registry sent it.
        }
      }
      const cacheable = upstream.ok && isPackumentCachePath(path) && contentType.includes('json')
      if (cacheable) {
        npmResponseCache.set(path, { status: upstream.status, contentType, body })
      }
      res.writeHead(upstream.status, {
        'content-type': contentType,
        'cache-control': cacheable ? 'public, max-age=60' : 'no-store',
        'content-length': String(body.length),
        ...cacheable ? { 'x-company-market-cache': 'miss' } : {},
      })
      res.end(body)
      return
    }
    res.writeHead(404)
    res.end('not found')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(message)
    res.writeHead(502, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'market index is unavailable' }))
  }
})

loadStoredIndex()
void refreshIndex()
server.listen(PORT, HOST, () => {
  console.log(`company market bridge http://${HOST}:${PORT}/index.json`)
  console.log(`catalog ${CATALOG}`)
  console.log(`npm ${NPM}`)
})
}
