// @vitest-environment node
/**
 * The app icon files (DESIGN.md 17.11, 17.14 check 15), drawn by
 * scripts/make-icons.ts: the manifest names a maskable icon in a file of its
 * own, every icon the manifest and index.html name exists at its stated
 * size, and the Home Screen icon and the maskable icon are fully opaque, so
 * no white or black edge shows where a launcher fills transparency.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '..')
const publicDir = resolve(root, 'public')

interface Png {
  width: number
  height: number
  /** RGBA, 4 bytes a pixel, row after row. */
  rgba: Uint8Array
}

/** Decodes an 8-bit RGB or RGBA PNG without interlacing, the only kinds this project writes. */
function decodePng(file: string): Png {
  const buf = readFileSync(file)
  expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  let offset = 8
  let width = 0
  let height = 0
  let colourType = 0
  const idat: Buffer[] = []
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const data = buf.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      expect(data[8], 'bit depth').toBe(8)
      colourType = data[9]
      expect([2, 6], 'colour type').toContain(colourType)
      expect(data[12], 'interlace').toBe(0)
    }
    if (type === 'IDAT') idat.push(data)
    offset += 12 + length
  }
  const channels = colourType === 6 ? 4 : 3
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const out = new Uint8Array(width * height * 4)
  let prev = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const cur = new Uint8Array(stride)
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? cur[i - channels] : 0
      const b = prev[i]
      const c = i >= channels ? prev[i - channels] : 0
      const p = a + b - c
      const pa = Math.abs(p - a)
      const pb = Math.abs(p - b)
      const pc = Math.abs(p - c)
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      const add = [0, a, b, (a + b) >> 1, paeth][filter]
      cur[i] = (line[i] + add) & 0xff
    }
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < 3; k++) out[(y * width + x) * 4 + k] = cur[x * channels + k]
      out[(y * width + x) * 4 + 3] = channels === 4 ? cur[x * channels + 3] : 255
    }
    prev = cur
  }
  return { width, height, rgba: out }
}

function fullyOpaque(png: Png): boolean {
  for (let i = 3; i < png.rgba.length; i += 4) if (png.rgba[i] !== 255) return false
  return true
}

/** The manifest's icons, read from vite.config.ts, where the manifest is written. */
function manifestIcons(): { src: string; sizes: string; purpose: string }[] {
  const vite = readFileSync(resolve(root, 'vite.config.ts'), 'utf8')
  return [...vite.matchAll(/\{ src: '([^']+)', sizes: '([^']+)', type: 'image\/png', purpose: '([^']+)' \}/g)].map((m) => ({
    src: m[1],
    sizes: m[2],
    purpose: m[3],
  }))
}

describe('app icons', () => {
  const icons = manifestIcons()

  it('lists icons for "any" at 192 and 512 and a maskable icon in a file of its own', () => {
    expect(icons.filter((i) => i.purpose === 'any').map((i) => i.sizes)).toEqual(['192x192', '512x512'])
    const maskable = icons.filter((i) => i.purpose === 'maskable')
    expect(maskable).toHaveLength(1)
    expect(icons.filter((i) => i.src === maskable[0].src)).toHaveLength(1)
  })

  it('has every manifest icon at its stated size', () => {
    for (const icon of icons) {
      const png = decodePng(resolve(publicDir, icon.src))
      expect(`${png.width}x${png.height}`, icon.src).toBe(icon.sizes)
    }
  })

  it('has every icon index.html links to, at its stated size, and no favicon.ico at the root', () => {
    const html = readFileSync(resolve(root, 'index.html'), 'utf8')
    const links = [...html.matchAll(/<link rel="(icon|apple-touch-icon)" href="\/([^"]+)"( type="[^"]+")?( sizes="(\d+)x\d+")?[^>]*>/g)]
    const hrefs = links.map((m) => m[2])
    expect(hrefs).toEqual(['icons/apple-touch-icon.png', 'icons/icon.svg', 'icons/icon-32.png'])
    for (const href of hrefs) expect(existsSync(resolve(publicDir, href)), href).toBe(true)
    expect(decodePng(resolve(publicDir, 'icons/icon-32.png')).width).toBe(32)
    expect(decodePng(resolve(publicDir, 'icons/apple-touch-icon.png')).width).toBe(180)
    expect(existsSync(resolve(publicDir, 'favicon.ico'))).toBe(false)
  })

  it('makes the Home Screen icon and the maskable icon fully opaque', () => {
    expect(fullyOpaque(decodePng(resolve(publicDir, 'icons/apple-touch-icon.png')))).toBe(true)
    const maskable = icons.find((i) => i.purpose === 'maskable')!
    expect(fullyOpaque(decodePng(resolve(publicDir, maskable.src)))).toBe(true)
  })

  it('keeps the sign inside the maskable safe zone: everything outside the centred 80 percent circle is the navy background', () => {
    const maskable = icons.find((i) => i.purpose === 'maskable')!
    const png = decodePng(resolve(publicDir, maskable.src))
    const c = png.width / 2
    // Collected and asserted once: one expect per pixel took seconds on a loaded machine.
    const off: string[] = []
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        if ((x + 0.5 - c) ** 2 + (y + 0.5 - c) ** 2 <= (0.4 * png.width) ** 2) continue
        const o = (y * png.width + x) * 4
        if (png.rgba[o] !== 0x0b || png.rgba[o + 1] !== 0x3d || png.rgba[o + 2] !== 0x91) off.push(`${x},${y}`)
      }
    }
    expect(off.slice(0, 10)).toEqual([])
  })

  it('draws the master SVG on the navy of the accent, with the bars hidden at 32 pixels and smaller', () => {
    const svg = readFileSync(resolve(publicDir, 'icons/icon.svg'), 'utf8')
    expect(svg).toContain('fill="#0b3d91"')
    expect(svg).toContain('@media (max-width: 32px) { .bars { display: none } }')
    // Nothing the content security policy would refuse when the page draws it as its mark.
    expect(svg).not.toMatch(/data:|<script|href=/)
  })
})
