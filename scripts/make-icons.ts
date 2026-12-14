/**
 * Draws the app icon (DESIGN.md 17.11) without any image dependency: a stop
 * sign with a timetable on it. A navy square, fully opaque; on it a white
 * sign plate with a post, and on the plate three navy bars of decreasing
 * length, the lines of a timetable. Only rectangles and rounded rectangles,
 * so this script can draw every size, anti-aliased by sampling each pixel
 * 4 by 4 times. Everything lies inside the centred circle whose diameter is
 * 80 percent of the canvas, the safe zone of a maskable icon. At 32 pixels
 * and smaller the bars are left out, because they would blur.
 *
 * Writes public/icons/:
 * - icon.svg, the master, also the browser icon where SVG icons work and
 *   the decorative mark above the first screen's heading (src/index.css);
 *   its own style hides the bars when it is drawn 32 pixels or smaller;
 * - icon-32.png, the browser icon elsewhere;
 * - apple-touch-icon.png, 180 pixels;
 * - icon-192.png and icon-512.png, the manifest's "any" icons;
 * - icon-maskable-512.png, the manifest's maskable icon, the art scaled to
 *   90 percent so it sits well inside the safe zone.
 *
 * Usage: npm run icons:generate
 */
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = resolve(root, 'public/icons')

type RGB = [number, number, number]
/** The light --accent of src/index.css. */
const NAVY: RGB = [0x0b, 0x3d, 0x91]
const WHITE: RGB = [0xff, 0xff, 0xff]
const NAVY_HEX = '#0b3d91'

interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
  r: number
}

/** The art on a canvas of 1 by 1. */
const PLATE: Rect = { x0: 0.28, y0: 0.18, x1: 0.72, y1: 0.52, r: 0.06 }
const POST: Rect = { x0: 0.465, y0: 0.5, x1: 0.535, y1: 0.82, r: 0 }
const BAR_HEIGHT = 0.04
const BAR_LEFT = 0.34
const BARS: Rect[] = [
  { x0: BAR_LEFT, y0: 0.24, x1: BAR_LEFT + 0.32, y1: 0.24 + BAR_HEIGHT, r: 0 },
  { x0: BAR_LEFT, y0: 0.33, x1: BAR_LEFT + 0.24, y1: 0.33 + BAR_HEIGHT, r: 0 },
  { x0: BAR_LEFT, y0: 0.42, x1: BAR_LEFT + 0.16, y1: 0.42 + BAR_HEIGHT, r: 0 },
]
/** At this size and below the bars are left out. */
const SMALL = 32

function inRect(x: number, y: number, b: Rect): boolean {
  if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) return false
  if (b.r === 0) return true
  const cx = Math.min(Math.max(x, b.x0 + b.r), b.x1 - b.r)
  const cy = Math.min(Math.max(y, b.y0 + b.r), b.y1 - b.r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= b.r * b.r
}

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

/** An opaque RGBA PNG: alpha is 255 everywhere. */
function encodePng(size: number, pixel: (x: number, y: number) => RGB): Buffer {
  const stride = size * 4 + 1
  const raw = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0 // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x, y)
      const o = y * stride + 1 + x * 4
      raw[o] = r
      raw[o + 1] = g
      raw[o + 2] = b
      raw[o + 3] = 255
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
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ])
}

const SAMPLES = 4

/** The icon at `size` pixels, the art scaled by `scale` about the centre. */
function icon(size: number, scale = 1): Buffer {
  const bars = size > SMALL
  return encodePng(size, (px, py) => {
    let white = 0
    for (let sy = 0; sy < SAMPLES; sy++) {
      for (let sx = 0; sx < SAMPLES; sx++) {
        // The sample's place on the unit canvas, then undone by the scale.
        const u = ((px + (sx + 0.5) / SAMPLES) / size - 0.5) / scale + 0.5
        const v = ((py + (sy + 0.5) / SAMPLES) / size - 0.5) / scale + 0.5
        const sign = inRect(u, v, PLATE) || inRect(u, v, POST)
        if (sign && !(bars && BARS.some((b) => inRect(u, v, b)))) white++
      }
    }
    const t = white / (SAMPLES * SAMPLES)
    return [0, 1, 2].map((i) => Math.round(NAVY[i] + (WHITE[i] - NAVY[i]) * t)) as RGB
  })
}

function svgRect(b: Rect, fill: string): string {
  const n = (v: number) => Number((v * 100).toFixed(2))
  const r = b.r > 0 ? ` rx="${n(b.r)}"` : ''
  return `<rect x="${n(b.x0)}" y="${n(b.y0)}" width="${n(b.x1 - b.x0)}" height="${n(b.y1 - b.y0)}"${r} fill="${fill}"/>`
}

/** The master SVG on a 100 by 100 canvas; drawn at 32 pixels or smaller it hides the bars itself. */
function svg(): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">',
    `<style>@media (max-width: ${SMALL}px) { .bars { display: none } }</style>`,
    `<rect width="100" height="100" fill="${NAVY_HEX}"/>`,
    svgRect(PLATE, '#ffffff'),
    svgRect(POST, '#ffffff'),
    `<g class="bars">${BARS.map((b) => svgRect(b, NAVY_HEX)).join('')}</g>`,
    '</svg>',
    '',
  ].join('\n')
}

mkdirSync(outDir, { recursive: true })
writeFileSync(resolve(outDir, 'icon.svg'), svg())
writeFileSync(resolve(outDir, 'icon-32.png'), icon(32))
writeFileSync(resolve(outDir, 'apple-touch-icon.png'), icon(180))
writeFileSync(resolve(outDir, 'icon-192.png'), icon(192))
writeFileSync(resolve(outDir, 'icon-512.png'), icon(512))
writeFileSync(resolve(outDir, 'icon-maskable-512.png'), icon(512, 0.9))
console.log(`Wrote icons to ${outDir}`)
