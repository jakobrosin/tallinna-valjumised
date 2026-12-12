/**
 * Generates placeholder PWA icons (PNG) without any image dependency: a
 * rounded blue tile with a simple white bus silhouette. Replace with real
 * artwork before public release.
 *
 * Usage: npm run icons:generate
 */
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = resolve(root, 'public/icons')

const BLUE: RGBA = [0x0b, 0x3d, 0x91, 255]
const WHITE: RGBA = [255, 255, 255, 255]
type RGBA = [number, number, number, number]

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff
  for (const b of buf) {
    c ^= b
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData))
  return Buffer.concat([len, typeAndData, crc])
}

function encodePng(size: number, pixel: (x: number, y: number) => RGBA): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0 // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y)
      const o = y * (size * 4 + 1) + 1 + x * 4
      raw[o] = r
      raw[o + 1] = g
      raw[o + 2] = b
      raw[o + 3] = a
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ])
}

function inRoundedRect(x: number, y: number, x0: number, y0: number, x1: number, y1: number, r: number) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = x < x0 + r ? x0 + r : x > x1 - r ? x1 - r : x
  const cy = y < y0 + r ? y0 + r : y > y1 - r ? y1 - r : y
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

function inCircle(x: number, y: number, cx: number, cy: number, r: number) {
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

function icon(size: number, maskable: boolean): Buffer {
  const s = size
  return encodePng(size, (x, y) => {
    // Tile background (full bleed for maskable, rounded otherwise)
    const bg = maskable || inRoundedRect(x, y, 0, 0, s - 1, s - 1, s * 0.2)
    if (!bg) return [0, 0, 0, 0]
    // Bus body
    const body = inRoundedRect(x, y, s * 0.22, s * 0.28, s * 0.78, s * 0.66, s * 0.07)
    const win1 = inRoundedRect(x, y, s * 0.28, s * 0.35, s * 0.47, s * 0.5, s * 0.02)
    const win2 = inRoundedRect(x, y, s * 0.53, s * 0.35, s * 0.72, s * 0.5, s * 0.02)
    const wheel1 = inCircle(x, y, s * 0.34, s * 0.7, s * 0.065)
    const wheel2 = inCircle(x, y, s * 0.66, s * 0.7, s * 0.065)
    if ((body && !win1 && !win2) || wheel1 || wheel2) return WHITE
    return BLUE
  })
}

mkdirSync(outDir, { recursive: true })
writeFileSync(resolve(outDir, 'icon-192.png'), icon(192, true))
writeFileSync(resolve(outDir, 'icon-512.png'), icon(512, true))
writeFileSync(resolve(outDir, 'apple-touch-icon.png'), icon(180, true))
console.log(`Wrote icons to ${outDir}`)
