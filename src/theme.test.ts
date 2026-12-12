// @vitest-environment node
/**
 * Computes WCAG contrast for the colour tokens in src/index.css, in the light
 * scheme and in the dark one, so a token change that breaks contrast fails
 * here. axe cannot test a field's border (WCAG 1.4.11), which is why this
 * exists (plan item 2.12).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(__dirname, 'index.css'), 'utf8')

/** The custom properties declared directly in a block of declarations. */
function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) out[m[1]] = m[2].toLowerCase()
  return out
}

/** The body of the first `:root { … }` at the top level, and the one inside the dark-scheme media query. */
function schemes(): { light: Record<string, string>; dark: Record<string, string> } {
  const light = /^:root\s*\{([^}]*)\}/m.exec(css)
  const dark = /@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(css)
  if (!light || !dark) throw new Error('index.css no longer has the expected :root blocks')
  const l = tokens(light[1])
  return { light: l, dark: { ...l, ...tokens(dark[1]) } }
}

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Text on a background: 4.5 to 1 (WCAG 1.4.3). */
const TEXT_PAIRS: [fg: string, bg: string, where: string][] = [
  ['--fg', '--bg', 'body text'],
  ['--muted', '--bg', 'hints, stop link details, status line'],
  ['--accent', '--bg', 'Back link and Refresh label'],
  ['--error', '--bg', 'location and stop list errors'],
  ['--accent-fg', '--accent', 'primary button'],
  ['--muted', '--bg', 'footer with the app name and build date'],
  ['--accent', '--bg', 'footer link "Kasutusjuhend" and the manual page\'s "Liigu muudatuste logi juurde"'],
  ['--fg', '--surface', 'stop link name under a hovering pointer'],
  ['--muted', '--surface', 'stop link details under a hovering pointer'],
]

/** Boundaries of controls and focus indicators against the page: 3 to 1 (WCAG 1.4.11). */
const BOUNDARY_PAIRS: [fg: string, bg: string, where: string][] = [
  ['--control-border', '--bg', 'search field border'],
  ['--accent', '--bg', 'button border, the search disclosure button and its triangle'],
  ['--focus', '--bg', 'focus outline'],
  ['--focus', '--surface', 'focus outline beside a stop link under a hovering pointer'],
]

/** The two bands of the focus ring against each other (W3C technique C40): 9 to 1. */
const FOCUS_BANDS: [outer: string, inner: string] = ['--focus', '--focus-inner']

describe('colour tokens in src/index.css', () => {
  const all = schemes()
  it('parses both schemes', () => {
    expect(Object.keys(all.light)).toContain('--control-border')
    expect(all.dark['--control-border']).not.toBe(all.light['--control-border'])
  })
  for (const scheme of ['light', 'dark'] as const) {
    const t = all[scheme]
    for (const [fg, bg, where] of TEXT_PAIRS) {
      it(`${scheme}: ${where} (${fg} on ${bg}) reaches 4.5 to 1`, () => {
        expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5)
      })
    }
    for (const [fg, bg, where] of BOUNDARY_PAIRS) {
      it(`${scheme}: ${where} (${fg} on ${bg}) reaches 3 to 1`, () => {
        expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(3)
      })
    }
  }
  for (const scheme of ['light', 'dark'] as const) {
    const [outer, inner] = FOCUS_BANDS
    it(`${scheme}: the two bands of the focus ring reach 9 to 1 against each other`, () => {
      const t = schemes()[scheme]
      expect(contrast(t[outer], t[inner])).toBeGreaterThanOrEqual(9)
    })
    it(`${scheme}: against every colour token, one band of the focus ring reaches 3 to 1`, () => {
      const t = schemes()[scheme]
      for (const [name, value] of Object.entries(t)) {
        if (name === outer || name === inner) continue
        const best = Math.max(contrast(t[outer], value), contrast(t[inner], value))
        expect(best, `${name} ${value}`).toBeGreaterThanOrEqual(3)
      }
    })
  }

  it('gives the status bar the page background, the top surface of every screen (no header since 12 December 2026)', () => {
    const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8')
    const meta = (scheme: string) =>
      new RegExp(`<meta name="theme-color" content="(#[0-9a-f]{6})" media="\\(prefers-color-scheme: ${scheme}\\)"`).exec(html)?.[1]
    expect(meta('light')).toBe(all.light['--bg'])
    expect(meta('dark')).toBe(all.dark['--bg'])
    const vite = readFileSync(resolve(__dirname, '../vite.config.ts'), 'utf8')
    expect(/theme_color: '(#[0-9a-f]{6})'/.exec(vite)?.[1]).toBe(all.light['--bg'])
  })
  it('computes the reference values right', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
    // The plan's figures for the old border token, which failed.
    expect(contrast('#c9ced8', '#ffffff')).toBeCloseTo(1.58, 2)
    expect(contrast('#4a5160', '#121212')).toBeCloseTo(2.35, 2)
  })
})
