/**
 * Rasterize NSIS installer brand images for the selected tenant.
 * Logo stays the shared `renderer/assets/mom-logo.png`.
 * Tenant id: `DSH_DESKTOP_TENANT`, blank → jxzr, unknown → throw.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TENANTS } from '../src/tenants/catalog.shared.mjs'

const TENANT_ENV_KEY = 'DSH_DESKTOP_TENANT'
const DEFAULT_TENANT_ID = 'jxzr'
const ASSISTANT_LINE = '工作助手'
const scriptDir = dirname(fileURLToPath(import.meta.url))
const outDir = join(scriptDir, '../installer/assets')
const logoPath = join(scriptDir, '../renderer/assets/mom-logo.png')

/**
 * @param {NodeJS.ProcessEnv | { readonly [key: string]: string | undefined }} env
 */
export function resolveInstallerTenant(env = process.env) {
  const raw = env[TENANT_ENV_KEY]
  const id = raw === undefined || raw.trim() === '' ? DEFAULT_TENANT_ID : raw.trim().toLowerCase()
  if (!Object.hasOwn(TENANTS, id)) {
    throw new Error(`unknown tenant id ${JSON.stringify(id)} for ${TENANT_ENV_KEY}`)
  }
  return TENANTS[id]
}

/**
 * Sidebar is two lines. A shortName that already ends with 工作助手, or that
 * contains whitespace, is split. Otherwise line 1 is the shortName and line 2
 * is 工作助手, which keeps 江西中软 / 工作助手.
 * @param {string} shortName
 * @returns {readonly [string, string]}
 */
export function installerSidebarLines(shortName) {
  const name = shortName.trim()
  if (name.endsWith(ASSISTANT_LINE) && name.length > ASSISTANT_LINE.length) {
    const head = name.slice(0, -ASSISTANT_LINE.length).trim()
    if (head !== '') return [head, ASSISTANT_LINE]
  }
  const parts = name.split(/\s+/u).filter(part => part !== '')
  if (parts.length >= 2) return [parts[0], parts.slice(1).join(' ')]
  return [name, ASSISTANT_LINE]
}

/**
 * @param {string} value
 * @returns {string}
 */
function xmlText(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function invokedDirectly() {
  const entry = process.argv[1]
  if (entry === undefined || entry === '') return false
  return resolve(entry) === resolve(fileURLToPath(import.meta.url))
}

async function loadSharp() {
  try {
    const mod = await import('sharp')
    return mod.default
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
    if (code !== 'ERR_MODULE_NOT_FOUND' && code !== 'MODULE_NOT_FOUND') throw error
    const roots = []
    if (process.env.DSH_BUILD_ROOT) roots.push(process.env.DSH_BUILD_ROOT)
    if (process.platform === 'win32') roots.push('C:\\dsh-src')
    else if (process.env.HOME) roots.push(join(process.env.HOME, 'dsh-src'))
    for (const root of roots) {
      const pkg = join(root, 'apps', 'desktop', 'package.json')
      if (!existsSync(pkg)) continue
      try {
        return createRequire(pkg)('sharp')
      } catch {
        // Try the next build root.
      }
    }
    throw error
  }
}

async function main() {
  const sharp = await loadSharp()
  const tenant = resolveInstallerTenant()
  const lines = installerSidebarLines(tenant.shortName)
  const logoBuf = readFileSync(logoPath)
  mkdirSync(outDir, { recursive: true })
  console.log(`installer brand: ${tenant.id} ${tenant.title}`)

  async function badge(size, shadow) {
    const logo = await sharp(logoBuf).resize(size, size).png().toBuffer()
    const pad = shadow ? Math.round(size * 0.15) : 0
    const canvas = size + pad * 2
    const rx = Math.round(size * 0.22)
    const layers = [{
      input: Buffer.from(`<svg width="${canvas}" height="${canvas}" xmlns="http://www.w3.org/2000/svg"><defs><filter id="f" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="${Math.max(1, Math.round(2 * size / 96))}" stdDeviation="${Math.max(1, Math.round(4 * size / 96))}" flood-color="#000" flood-opacity="0.12"/></filter></defs><rect x="${pad}" y="${pad}" width="${size}" height="${size}" rx="${rx}" fill="#FFFFFF"${shadow ? ' filter="url(#f)"' : ''}/></svg>`),
    }]
    const mask = Buffer.from(`<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><rect width="${size}" height="${size}" rx="${rx}" fill="#fff"/></svg>`)
    const rounded = await sharp(logo).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer()
    layers.push({ input: rounded, top: pad, left: pad })
    const buf = await sharp({
      create: { width: canvas, height: canvas, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    }).composite(layers).png().toBuffer()
    return { buffer: buf, size: canvas }
  }

  async function brand({ width, height, scale, text }) {
    const b = await badge(Math.round(96 * scale), true)
    const fontSize = Math.round(28 * scale)
    const textSvg = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${Math.round(48 * scale)}">
  <text x="50%" y="70%" text-anchor="middle" fill="${text}"
    font-family="Microsoft YaHei UI, PingFang SC, sans-serif"
    font-size="${fontSize}" font-weight="600">${xmlText(tenant.title)}</text>
</svg>`)
    const textPng = await sharp(textSvg).png().toBuffer()
    const gap = Math.round(18 * scale)
    const totalH = b.size + gap + Math.round(48 * scale)
    const top = Math.round((height - totalH) / 2)
    return sharp({
      create: {
        width,
        height,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite([
        { input: b.buffer, top, left: Math.round((width - b.size) / 2) },
        { input: textPng, top: top + b.size + gap, left: 0 },
      ])
      .png()
      .toBuffer()
  }

  async function sidebar({ width, height, dark }) {
    const scale = width / 164
    const b = await badge(Math.round(96 * scale * 1.1), false)
    const fontSize = Math.round(14 * scale)
    const fill = dark ? '#F9FAFB' : '#0F1115'
    const textSvg = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${Math.round(80 * scale)}">
  <text x="50%" y="40%" text-anchor="middle" fill="${fill}"
    font-family="Microsoft YaHei UI, PingFang SC, sans-serif"
    font-size="${fontSize}" font-weight="600">${xmlText(lines[0])}</text>
  <text x="50%" y="75%" text-anchor="middle" fill="${fill}"
    font-family="Microsoft YaHei UI, PingFang SC, sans-serif"
    font-size="${fontSize}" font-weight="600">${xmlText(lines[1])}</text>
</svg>`)
    const textPng = await sharp(textSvg).png().toBuffer()
    const top = Math.round(height * 0.28)
    return sharp({
      create: {
        width,
        height,
        channels: 4,
        background: dark ? { r: 21, g: 21, b: 23, alpha: 1 } : { r: 255, g: 255, b: 255, alpha: 1 },
      },
    })
      .composite([
        { input: b.buffer, top, left: Math.round((width - b.size) / 2) },
        { input: textPng, top: top + b.size + Math.round(16 * scale), left: 0 },
      ])
      .png()
      .toBuffer()
  }

  const jobs = [
    ['brand.png', await brand({
      width: 600, height: 196, scale: 1, text: '#0F1115',
    })],
    ['brand-2x.png', await brand({
      width: 1200, height: 392, scale: 2, text: '#0F1115',
    })],
    ['brand-dark.png', await brand({
      width: 600, height: 196, scale: 1, text: '#F9FAFB',
    })],
    ['brand-dark-2x.png', await brand({
      width: 1200, height: 392, scale: 2, text: '#F9FAFB',
    })],
    ['uninstaller-sidebar.png', await sidebar({ width: 164, height: 314, dark: false })],
  ]

  for (const [file, buffer] of jobs) {
    writeFileSync(join(outDir, file), buffer)
    console.log('wrote', file, buffer.length)
  }
}

if (invokedDirectly()) {
  await main()
}
