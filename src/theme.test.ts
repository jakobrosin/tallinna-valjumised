// @vitest-environment node
/**
 * Checks src/index.css without a browser:
 * - the WCAG contrast of every colour pair of DESIGN.md 17.13, in the light
 *   scheme and in the dark one, so a token change that breaks contrast fails
 *   here (axe cannot test a field's border, WCAG 1.4.11, plan item 2.12);
 * - that colours, text sizes and spacing come only from the token blocks
 *   (17.14 check 3), with each exception named and its reason given;
 * - that the theme colours and the manifest follow the page colour (17.14
 *   check 14);
 * - that the departure row's wide or stacked switch is 17 times the body
 *   size (17.7).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(__dirname, 'index.css'), 'utf8')
const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')

/** The custom properties declared directly in a block of declarations. */
function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) out[m[1]] = m[2].toLowerCase()
  return out
}

const LIGHT_BLOCK = /^:root\s*\{([^}]*)\}/m
const DARK_BLOCK = /@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}/

/** The body of the first `:root { … }` at the top level, and the one inside the dark-scheme media query. */
function schemes(): { light: Record<string, string>; dark: Record<string, string> } {
  const light = LIGHT_BLOCK.exec(withoutComments)
  const dark = DARK_BLOCK.exec(withoutComments)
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

/** Text on a background: 4.5 to 1 in both schemes (WCAG 1.4.3), held at 4.5 even for large text. Pairs 1 to 10 of 17.13. */
const TEXT_PAIRS: [fg: string, bg: string, where: string][] = [
  ['--fg', '--bg', '1, headings, the landmark sentence, the manual, bold status text'],
  ['--fg', '--panel', '2, stop names, destinations, stale row text, empty-state text, field text'],
  ['--fg', '--panel-hover', '3, a stop name under a hovering pointer'],
  ['--muted', '--bg', '4, the status line and its visible copy, the hint, the truncation notice, the footer version line'],
  ['--muted', '--panel', '5, stop link details, the mode word, the following departure, "graafiku järgi"'],
  ['--muted', '--panel-hover', '6, stop link details under a hovering pointer'],
  ['--accent', '--bg', '7, "Tagasi", "Kasutusjuhend", the jump link, secondary button labels, links in the manual'],
  ['--accent', '--panel', '8, a link or button later placed in a panel'],
  ['--accent-fg', '--accent', '9, the primary button label and the line number in its box'],
  ['--error', '--bg', '10, location and stop list errors'],
  ['--error', '--panel', '10, an error placed on a panel'],
]

/** Boundaries of controls and focus indicators: 3 to 1 in both schemes (WCAG 1.4.11). Pairs 11 to 16 of 17.13. */
const BOUNDARY_PAIRS: [fg: string, bg: string, where: string][] = [
  ['--control-border', '--bg', '11, the search field edge against the page'],
  ['--control-border', '--panel', '12, the search field edge against its own fill'],
  ['--accent', '--bg', '13, secondary button outlines, the disclosure triangle, the primary button fill against the page'],
  ['--focus', '--bg', '14, the focus ring on the page'],
  ['--focus', '--panel', '15, the focus ring on a panel'],
  ['--focus', '--panel-hover', '16, the focus ring beside a stop link under a hovering pointer'],
]

/** The two bands of the focus ring against each other (W3C technique C40): 9 to 1. Pair 17 of 17.13. */
const FOCUS_BANDS: [outer: string, inner: string] = ['--focus', '--focus-inner']

/**
 * Recorded with no threshold (17.13): no meaning depends on them. Kept here
 * so a reader sees the values, and so they stay distinguishable at all.
 */
const DECORATIVE_PAIRS: [a: string, b: string, where: string][] = [
  ['--border', '--panel', 'hairline on a panel'],
  ['--border', '--bg', 'panel edge and footer line on the page'],
  ['--panel', '--bg', 'a panel on the page'],
  ['--accent', '--panel', 'the line box fill on its row (the number inside it is pair 9)'],
]

describe('colour tokens in src/index.css', () => {
  const all = schemes()
  it('parses both schemes, with every role of 17.3', () => {
    for (const role of [
      '--bg',
      '--panel',
      '--panel-hover',
      '--fg',
      '--muted',
      '--accent',
      '--accent-fg',
      '--border',
      '--control-border',
      '--focus',
      '--focus-inner',
      '--error',
    ]) {
      expect(all.light[role], role).toMatch(/^#[0-9a-f]{6}$/)
      expect(all.dark[role], role).toMatch(/^#[0-9a-f]{6}$/)
    }
    expect(all.dark['--control-border']).not.toBe(all.light['--control-border'])
    // --surface was renamed --panel-hover (17.13).
    expect(all.light['--surface']).toBeUndefined()
  })
  it('has the approved values of 17.3', () => {
    expect(all.light).toMatchObject({ '--bg': '#f4f6fa', '--panel': '#ffffff', '--panel-hover': '#e9edf4', '--muted': '#4a5263' })
    expect(all.dark).toMatchObject({ '--bg': '#0f1115', '--panel': '#1b1e25', '--panel-hover': '#262a33', '--focus-inner': '#0f1115' })
  })
  for (const scheme of ['light', 'dark'] as const) {
    const t = all[scheme]
    for (const [fg, bg, where] of TEXT_PAIRS) {
      it(`${scheme}: pair ${where} (${fg} on ${bg}) reaches 4.5 to 1`, () => {
        expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5)
      })
    }
    for (const [fg, bg, where] of BOUNDARY_PAIRS) {
      it(`${scheme}: pair ${where} (${fg} on ${bg}) reaches 3 to 1`, () => {
        expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(3)
      })
    }
    it(`${scheme}: the pairs without a threshold are still told apart`, () => {
      for (const [a, b, where] of DECORATIVE_PAIRS) expect(contrast(t[a], t[b]), where).toBeGreaterThan(1)
    })
  }
  for (const scheme of ['light', 'dark'] as const) {
    const [outer, inner] = FOCUS_BANDS
    it(`${scheme}: pair 17, the two bands of the focus ring reach 9 to 1 against each other`, () => {
      const t = schemes()[scheme]
      expect(contrast(t[outer], t[inner])).toBeGreaterThanOrEqual(9)
    })
    it(`${scheme}: pair 18, against every colour token one band of the focus ring reaches 3 to 1`, () => {
      const t = schemes()[scheme]
      for (const [name, value] of Object.entries(t)) {
        if (name === outer || name === inner) continue
        const best = Math.max(contrast(t[outer], value), contrast(t[inner], value))
        expect(best, `${name} ${value}`).toBeGreaterThanOrEqual(3)
      }
    })
  }

  it('matches the figures computed for approval in 17.13, light then dark, to the first decimal', () => {
    // 17.13 lists one decimal, cut rather than rounded in places (5.25 is given as 5.2), so 0.06 either way.
    const FIGURES: [a: string, b: string, light: number, dark: number][] = [
      ['--fg', '--bg', 16.1, 16.6],
      ['--fg', '--panel', 17.4, 14.6],
      ['--fg', '--panel-hover', 14.8, 12.6],
      ['--muted', '--bg', 7.3, 10.6],
      ['--muted', '--panel', 7.8, 9.3],
      ['--muted', '--panel-hover', 6.7, 8.0],
      ['--accent', '--bg', 9.3, 9.1],
      ['--accent', '--panel', 10.0, 8.1],
      ['--accent-fg', '--accent', 10.0, 7.8],
      ['--error', '--bg', 7.6, 11.1],
      ['--error', '--panel', 8.3, 9.8],
      ['--control-border', '--bg', 4.4, 5.2],
      ['--control-border', '--panel', 4.8, 4.6],
      ['--focus', '--panel-hover', 8.6, 6.9],
      ['--focus', '--focus-inner', 10.0, 9.1],
      ['--border', '--panel', 1.4, 1.5],
      ['--border', '--bg', 1.3, 1.7],
      ['--panel', '--bg', 1.08, 1.13],
    ]
    for (const [a, b, light, dark] of FIGURES) {
      expect(Math.abs(contrast(all.light[a], all.light[b]) - light), `light ${a} on ${b}`).toBeLessThanOrEqual(0.06)
      expect(Math.abs(contrast(all.dark[a], all.dark[b]) - dark), `dark ${a} on ${b}`).toBeLessThanOrEqual(0.06)
    }
  })

  it('gives the status bar the page background, the top surface of every screen (no header since 12 December 2026)', () => {
    const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8')
    const meta = (scheme: string) =>
      new RegExp(`<meta name="theme-color" content="(#[0-9a-f]{6})" media="\\(prefers-color-scheme: ${scheme}\\)"`).exec(html)?.[1]
    expect(meta('light')).toBe(all.light['--bg'])
    expect(meta('dark')).toBe(all.dark['--bg'])
    const vite = readFileSync(resolve(__dirname, '../vite.config.ts'), 'utf8')
    expect(/theme_color: '(#[0-9a-f]{6})'/.exec(vite)?.[1]).toBe(all.light['--bg'])
    // The Home Screen launch screen takes the page colour too (17.3, 17.14 check 14).
    expect(/background_color: '(#[0-9a-f]{6})'/.exec(vite)?.[1]).toBe(all.light['--bg'])
  })
  it('computes the reference values right', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
    // The plan's figures for the old border token, which failed.
    expect(contrast('#c9ced8', '#ffffff')).toBeCloseTo(1.58, 2)
    expect(contrast('#4a5160', '#121212')).toBeCloseTo(2.35, 2)
  })
})

/** Each declaration outside the two colour token blocks, with the selector or at-rule it sits in. */
function declarations(): { where: string; property: string; value: string }[] {
  const light = LIGHT_BLOCK.exec(withoutComments)
  const dark = DARK_BLOCK.exec(withoutComments)
  let rest = withoutComments
  for (const m of [light, dark]) if (m) rest = rest.replace(m[0].startsWith('@') ? /:root\s*\{[^}]*\}/.exec(m[0])![0] : m[0], '')
  const out: { where: string; property: string; value: string }[] = []
  // Innermost blocks: a prelude, then declarations with no nested braces.
  for (const block of rest.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    const where = block[1].trim().replace(/\s+/g, ' ')
    for (const d of block[2].split(';')) {
      const i = d.indexOf(':')
      if (i === -1) continue
      out.push({ where, property: d.slice(0, i).trim(), value: d.slice(i + 1).trim() })
    }
  }
  return out
}

/** CSS named colours a hand might type; `transparent` and `currentColor` are keywords, allowed below. */
const NAMED_COLOURS =
  /\b(white|black|red|green|blue|navy|gray|grey|silver|maroon|purple|fuchsia|lime|olive|yellow|teal|aqua|orange|pink|brown|gold|beige|tan|ivory|indigo|violet|cyan|magenta|crimson|coral|salmon|khaki|lavender|plum|orchid|tomato|wheat|snow|linen|azure|chocolate|darkblue|lightgray|lightgrey|darkgray|darkgrey|whitesmoke|ghostwhite|aliceblue|dimgray|dimgrey|slategray|slategrey|steelblue|royalblue|midnightblue)\b/i

const SPACING_PROPERTY = /^(margin|padding|gap|row-gap|column-gap)(-(top|right|bottom|left|block|inline)(-(start|end))?)?$/
const SPACE_TERM = /^(0|auto|var\(--space-[1-8]\)|var\(--inset\))$/
/** The safe-area additions of 17.5: a space token plus the device's inset. */
const SAFE_AREA_TERM = /^calc\((var\(--space-[1-8]\) \+ )+env\(safe-area-inset-(top|bottom)\)\)$/

/** A value split at the spaces outside parentheses: "calc(a + b) var(--x)" gives two terms. */
function topLevelTerms(value: string): string[] {
  const terms: string[] = []
  let depth = 0
  let current = ''
  for (const ch of value) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (/\s/.test(ch) && depth === 0) {
      if (current) terms.push(current)
      current = ''
    } else current += ch
  }
  if (current) terms.push(current)
  return terms
}

/**
 * The exceptions to "tokens only", each with its reason (17.14 check 3).
 * Focus offsets, border widths and the triangles' sizes are not colours,
 * text sizes or spacing and are not checked at all.
 */
const SPACING_EXCEPTIONS: { where: string; property: string; value: string; reason: string }[] = [
  {
    where: '.visually-hidden',
    property: 'margin',
    value: '-1px',
    reason: 'the standard visually-hidden pattern; the element takes no space',
  },
]
const FONT_SIZE_EXCEPTIONS: { where: string; value: string; reason: string }[] = [
  {
    where: '.search-section input',
    value: 'max(16px, var(--text-body))',
    reason: 'the field keeps a 16 pixel floor so iOS never zooms the page when it takes focus (17.3)',
  },
]

describe('tokens only (DESIGN.md 17.14, check 3)', () => {
  const decls = declarations()
  it('finds the declarations outside the token blocks', () => {
    expect(decls.length).toBeGreaterThan(100)
    expect(decls.some((d) => d.property.startsWith('--bg'))).toBe(false)
  })
  it('uses no hex, rgb, hsl or named colour outside the two token blocks', () => {
    const bad = decls.filter((d) => {
      if (d.property.startsWith('--')) return true // a token declared outside its block
      const v = d.value.replace(/url\([^)]*\)/g, '')
      return /#[0-9a-f]{3,8}\b/i.test(v) || /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.test(v) || NAMED_COLOURS.test(v)
    })
    expect(bad).toEqual([])
  })
  it('uses only --space tokens, --inset, 0 or auto for margin, padding and gap', () => {
    const bad = decls.filter((d) => {
      if (!SPACING_PROPERTY.test(d.property)) return false
      if (SPACING_EXCEPTIONS.some((e) => e.where === d.where && e.property === d.property && e.value === d.value)) return false
      return !topLevelTerms(d.value).every((t) => SPACE_TERM.test(t) || SAFE_AREA_TERM.test(t))
    })
    expect(bad).toEqual([])
  })
  it('uses only the four text-size tokens for font sizes', () => {
    const bad = decls.filter(
      (d) =>
        d.property === 'font-size' &&
        !/^(var\(--text-(small|body|large|display)\)|inherit)$/.test(d.value) &&
        !FONT_SIZE_EXCEPTIONS.some((e) => e.where === d.where && e.value === d.value),
    )
    expect(bad).toEqual([])
  })
  it('uses only the two weight tokens for font weights', () => {
    const bad = decls.filter((d) => d.property === 'font-weight' && !/^var\(--weight-(regular|bold)\)$/.test(d.value))
    expect(bad).toEqual([])
  })
  it('lists a reason for every exception', () => {
    for (const e of [...SPACING_EXCEPTIONS, ...FONT_SIZE_EXCEPTIONS]) expect(e.reason.length).toBeGreaterThan(20)
  })
})

describe('the departure row form (DESIGN.md 17.7)', () => {
  it('switches to the wide form at 17 times the body size, written in rem so it follows the iOS text size', () => {
    const body = /--text-body:\s*([\d.]+)rem;/.exec(withoutComments)?.[1]
    const threshold = /@container departure \(min-width: ([\d.]+)rem\)/.exec(withoutComments)?.[1]
    expect(body).toBeDefined()
    expect(threshold).toBeDefined()
    expect(Number(threshold)).toBeCloseTo(17 * Number(body), 6)
  })
  it('never uses display: contents, which can take a list, an item or a heading out of the tree in WebKit', () => {
    expect(withoutComments).not.toMatch(/display:\s*contents/)
  })
})
