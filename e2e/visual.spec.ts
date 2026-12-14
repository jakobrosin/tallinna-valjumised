/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test'
import {
  CENTRAL_TALLINN,
  MIXED_DEPARTURES,
  SEARCH_RESULTS,
  SIRI_URL,
  expectNoSeriousA11yViolations,
  mockSiri,
  openSearch,
  primaryPointer,
  scriptGeolocation,
  siriBody,
} from './helpers.ts'

/**
 * The measurable rules of the visual design pass (DESIGN.md 17.14, checks 4
 * to 13). They are regression guards for the look, in Chromium only: they
 * say nothing about how a page sounds (e2e/a11y-tree.spec.ts guards that)
 * and they do not replace the sighted review of 17.15 or the device checks
 * of 17.17. Chromium has no iOS text size, so "200 percent text" is the
 * root font set to 200 percent in the page, which is what iOS does to rem.
 */

const STOP = '/stop/3605'

type State =
  | 'home before location'
  | 'home located'
  | 'home search empty'
  | 'home search results'
  | 'home location denied'
  | 'home stop list failed'
  | 'stop live'
  | 'stop stale'
  | 'stop paused'
  | 'stop empty'
  | 'stop failed'
  | 'manual'

const ALL_STATES: State[] = [
  'home before location',
  'home located',
  'home search empty',
  'home search results',
  'home location denied',
  'home stop list failed',
  'stop live',
  'stop stale',
  'stop paused',
  'stop empty',
  'stop failed',
  'manual',
]

async function advance(page: Page, ms: number, step = 1000) {
  for (let done = 0; done < ms; done += step) {
    await page.clock.runFor(Math.min(step, ms - done))
    await page.waitForTimeout(10)
  }
}

/** Opens a primary state. Clock-driven states hand the clock back afterwards, so layout checks run in real time. */
async function open(page: Page, state: State) {
  switch (state) {
    case 'home before location':
      await page.goto('/')
      await expect(page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })).toBeVisible()
      return
    case 'home located':
      await scriptGeolocation(page, [{ ...CENTRAL_TALLINN, accuracy: 20 }])
      await page.goto('/')
      await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
      await expect(page.getByRole('list', { name: 'Lähimad peatused' })).toBeVisible()
      return
    case 'home search empty':
      await page.goto('/')
      await openSearch(page)
      await expect(page.locator('.hint')).toBeVisible()
      return
    case 'home search results': {
      await page.goto('/')
      const field = await openSearch(page)
      await field.fill('vabaduse')
      await expect(page.getByRole('list', SEARCH_RESULTS)).toBeVisible()
      return
    }
    case 'home location denied':
      await scriptGeolocation(page, [{ error: 1 }])
      await page.goto('/')
      await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
      await expect(page.locator('.inline-error')).toBeVisible()
      return
    case 'home stop list failed':
      await page.route('**/stops.json', (route) => route.fulfill({ status: 503, body: 'down' }))
      await page.goto('/')
      await expect(page.getByRole('button', { name: 'Proovi uuesti' })).toBeVisible()
      return
    case 'stop live':
      await mockSiri(page, MIXED_DEPARTURES)
      await page.goto(STOP)
      await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
      return
    case 'stop stale': {
      let fail = false
      await page.route(SIRI_URL, (route) =>
        fail
          ? route.fulfill({ status: 503, body: 'down' })
          : route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body: siriBody('3605', MIXED_DEPARTURES) }),
      )
      await page.clock.install()
      await page.goto(STOP)
      await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
      fail = true
      await advance(page, 52_000)
      await expect(page.locator('.update-status')).toHaveText(/Andmed on aegunud\./)
      await page.clock.resume()
      return
    }
    case 'stop paused':
      await primaryPointer(page, 'fine')
      await mockSiri(page, [
        { line: '21', destination: 'Landi', inSeconds: 300 },
        { line: '21', destination: 'Landi', inSeconds: 2400 },
      ])
      await page.clock.install()
      await page.goto(STOP)
      await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
      await advance(page, 15 * 60_000 + 5000, 5000)
      await expect(page.locator('.update-status')).toHaveText(/Uuendamine on peatatud\./)
      await page.clock.resume()
      return
    case 'stop empty':
      await mockSiri(page, [])
      await page.goto(STOP)
      await expect(page.locator('.empty-state')).toBeVisible()
      return
    case 'stop failed':
      await page.route(SIRI_URL, (route) => route.fulfill({ status: 503, body: 'down' }))
      await page.goto(STOP)
      await expect(page.locator('.update-status')).toHaveText(/pole praegu saadaval/)
      return
    case 'manual':
      await page.goto('/juhend')
      await expect(page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })).toBeVisible()
      return
  }
}

async function largeText(page: Page, on: boolean) {
  await page.evaluate((on) => {
    document.documentElement.style.fontSize = on ? '200%' : ''
  }, on)
}

/**
 * Installs `window.__visibleText()`: the elements that show text of their
 * own to a sighted person: a direct text node with something in it, a box
 * on screen, not visually hidden, and not the transparent spoken sentence
 * laid over a departure row. Call before opening a state.
 */
async function installVisibleText(page: Page) {
  await page.addInitScript(() => {
    ;(window as unknown as { __visibleText: () => Element[] }).__visibleText = () => {
      const out: Element[] = []
      for (const el of document.querySelectorAll('body *')) {
        if (el.closest('.visually-hidden, .row-sentence, script, style, title')) continue
        const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '')
        if (!own || el.getClientRects().length === 0) continue
        out.push(el)
      }
      return out
    }
  })
}

test.describe('17.14 check 4: four text sizes and two weights', () => {
  for (const state of ALL_STATES) {
    test(state, async ({ page }) => {
      if (state === 'stop paused') test.setTimeout(90_000)
      await installVisibleText(page)
      await open(page, state)
      const bad = await page.evaluate(() => {
        const root = parseFloat(getComputedStyle(document.documentElement).fontSize)
        const body = 1.0625 * root
        const sizes = [0.875 * root, body, Math.min(1.5 * root, body + 8), Math.min(2 * root, body + 16)]
        const els = (window as unknown as { __visibleText: () => Element[] }).__visibleText()
        return els
          .map((el) => {
            const cs = getComputedStyle(el)
            const size = parseFloat(cs.fontSize)
            const weight = cs.fontWeight
            const okSize = el.matches('input') || sizes.some((s) => Math.abs(s - size) < 0.05)
            const okWeight = weight === '400' || weight === '700'
            return okSize && okWeight ? null : `${el.tagName.toLowerCase()}.${el.className} "${el.textContent?.slice(0, 30)}" ${size}px ${weight}`
          })
          .filter((x) => x !== null)
      })
      expect(bad).toEqual([])
    })
  }
})

test.describe('17.14 checks 5, 6 and 7: the departure rows at default text', () => {
  for (const width of [375, 1280]) {
    test(`equal right edges and equal line boxes at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await open(page, 'stop live')
      const m = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.departure-list > li')]
        return {
          forms: rows.map((li) => getComputedStyle(li.querySelector('.departure-visual')!).display),
          rights: rows.map((li) => li.querySelector('.departure-next')!.getBoundingClientRect().right),
          boxes: rows.map((li) => {
            const box = li.querySelector('.departure-number')!
            return { name: box.textContent ?? '', width: box.getBoundingClientRect().width }
          }),
          destinations: rows.map((li) => ({
            name: li.querySelector('.departure-number')!.textContent ?? '',
            left: li.querySelector('.departure-destination')!.getBoundingClientRect().left,
          })),
        }
      })
      expect(m.forms.every((f) => f === 'grid'), m.forms.join()).toBe(true)
      expect(Math.max(...m.rights) - Math.min(...m.rights)).toBeLessThanOrEqual(1)
      const short = m.boxes.filter((b) => b.name.length <= 3).map((b) => b.width)
      expect(short.length).toBeGreaterThan(3)
      expect(Math.max(...short) - Math.min(...short)).toBeLessThanOrEqual(0.5)
      // Destinations start on one vertical line in rows whose line name has up to three characters.
      const lefts = m.destinations.filter((d) => d.name.length <= 3).map((d) => d.left)
      expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(0.5)
    })
  }

  test('tabular digits on the line box, the times and the status line', async ({ page }) => {
    await open(page, 'stop live')
    const values = await page.evaluate(() =>
      ['.departure-number', '.departure-next', '.departure-after', '.update-status'].flatMap((sel) =>
        [...document.querySelectorAll(sel)].map((el) => `${sel} ${getComputedStyle(el).fontVariantNumeric}`),
      ),
    )
    expect(values.length).toBeGreaterThan(10)
    for (const v of values) expect(v).toContain('tabular-nums')
  })

  test('every live row is at least 50 pixels tall at 375 pixels', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await open(page, 'stop live')
    const heights = await page.locator('.departure-list > li').evaluateAll((lis) => lis.map((li) => li.getBoundingClientRect().height))
    expect(heights.length).toBe(7)
    for (const h of heights) expect(h).toBeGreaterThanOrEqual(50)
  })

  test('the next time is the largest text in a live row; a stale row has no large time and starts with "Aegunud."', async ({
    page,
  }) => {
    await open(page, 'stop stale')
    const rows = page.locator('.departure-list > li')
    await expect(rows.first().locator('.time-value')).toHaveCount(0)
    for (const text of await page.locator('.departure-times').allTextContents()) expect(text).toMatch(/^Aegunud\. /)
    const sizes = await page.locator('.departure-times .departure-next').evaluateAll((els) =>
      els.map((el) => getComputedStyle(el).fontSize),
    )
    const body = await page.locator('body').evaluate((b) => getComputedStyle(b).fontSize)
    for (const s of sizes) expect(s).toBe(body)
  })
})

test.describe('17.14 check 11: stacking, and the spoken sentence still covering the row', () => {
  test('at 320 pixels with 200 percent text every row stacks; the sentence covers each row', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    await open(page, 'stop live')
    await largeText(page, true)
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('.departure-list > li')].map((li) => {
        const r = li.getBoundingClientRect()
        const s = li.querySelector('.row-sentence')!.getBoundingClientRect()
        return {
          form: getComputedStyle(li.querySelector('.departure-visual')!).display,
          cover: [r.x - s.x, r.y - s.y, r.width - s.width, r.height - s.height].map(Math.abs),
        }
      }),
    )
    for (const row of rows) {
      expect(row.form).toBe('flex')
      for (const d of row.cover) expect(d).toBeLessThanOrEqual(1)
    }
    // The list keeps its role and its name; the items stay list items.
    await expect(page.getByRole('list', { name: 'Väljumised' }).getByRole('listitem')).toHaveCount(7)
    await expectNoSeriousA11yViolations(page)
  })

  test('at 375 pixels at default text every row is wide', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await open(page, 'stop live')
    const forms = await page.locator('.departure-visual').evaluateAll((els) => els.map((el) => getComputedStyle(el).display))
    expect(forms).toEqual(Array(7).fill('grid'))
  })
})

/*
 * Fonts differ in width: Chromium on Linux falls back to a much wider face
 * than macOS, and Android phones have their own. These cases run the row
 * under a wide font, and under a wide font with extra letter spacing, so a
 * layout tuned to one font fails here too. Set through the CSSOM, which the
 * CSP allows, before the app renders.
 */
type Font = 'default font' | 'wide font' | 'wide font, spaced'
const FONTS: Font[] = ['default font', 'wide font', 'wide font, spaced']

async function useFont(page: Page, font: Font, rootPx?: number) {
  await page.addInitScript(
    ({ font, rootPx }) => {
      document.addEventListener('DOMContentLoaded', () => {
        const root = document.documentElement.style
        if (rootPx !== undefined) root.fontSize = `${rootPx}px`
        if (font !== 'default font') root.fontFamily = "Verdana, 'DejaVu Sans', sans-serif"
        if (font === 'wide font, spaced') document.body.style.letterSpacing = '0.08em'
      })
    },
    { font, rootPx },
  )
}

/**
 * The rule of 17.7 for the destination, measured per word: a word of the
 * destination lies on one line unless the word alone is wider than the line
 * the row gives its text (the row less the box and its gap). Returns the
 * words that break without being that wide, and whether the page scrolls
 * sideways.
 */
async function destinationBreaks(page: Page) {
  return page.evaluate(() => {
    const broken: string[] = []
    for (const li of document.querySelectorAll('.departure-list > li')) {
      const dest = li.querySelector<HTMLElement>('.departure-destination')!
      const line = li.querySelector<HTMLElement>('.departure-line') ?? li.querySelector<HTMLElement>('.departure-visual')!
      const text = dest.firstChild as Text
      let from = 0
      for (const word of (text.textContent ?? '').split(' ')) {
        const range = document.createRange()
        range.setStart(text, from)
        range.setEnd(text, from + word.length)
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
        from += word.length + 1
        if (lines <= 1) continue
        const probe = document.createElement('span')
        probe.style.whiteSpace = 'nowrap'
        probe.textContent = word
        dest.append(probe)
        const wordWidth = probe.getBoundingClientRect().width
        probe.remove()
        if (wordWidth <= line.clientWidth) broken.push(`${word} (${Math.round(wordWidth)} of ${line.clientWidth} pixels)`)
      }
    }
    return { broken, sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth }
  })
}

test.describe('the wide row: the destination breaks only between words, in any font', () => {
  test('at 375 pixels a 14-letter destination stays on one line beside a long second line, with or without "graafiku järgi"', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockSiri(page, [
      { line: '8', destination: 'Tehnikaülikool', inSeconds: 400 },
      { line: '36', destination: 'Tehnikaülikool', inSeconds: 600, predicted: false },
      { line: '21', destination: 'Tehnikaülikool', inSeconds: 150 },
      { line: '21', destination: 'Tehnikaülikool', inSeconds: 1010 },
    ])
    await page.goto(STOP)
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('.departure-list > li')].map((li) => {
        const dest = li.querySelector<HTMLElement>('.departure-destination')!
        const next = li.querySelector<HTMLElement>('.departure-next')!
        const figure = li.querySelector<HTMLElement>('.departure-next .time-figure')!
        const value = li.querySelector<HTMLElement>('.departure-next .time-value')!
        // A zero-size inline-block sits with its bottom on the baseline of the text around it.
        const baseline = (el: HTMLElement) => {
          const probe = document.createElement('span')
          probe.style.cssText = 'display:inline-block;width:0;height:0'
          el.prepend(probe)
          const y = probe.getBoundingClientRect().bottom
          probe.remove()
          return y
        }
        return {
          form: getComputedStyle(li.querySelector('.departure-visual')!).display,
          text: li.querySelector('.departure-visual')!.textContent ?? '',
          destHeight: dest.getBoundingClientRect().height,
          lineHeight: parseFloat(getComputedStyle(dest).lineHeight),
          nextWidth: next.getBoundingClientRect().width,
          figureWidth: figure.getBoundingClientRect().width,
          baselines: [baseline(dest), baseline(value)],
        }
      }),
    )
    expect(rows.map((r) => r.text)).toEqual([
      expect.stringContaining('seejärel 17 min'),
      expect.stringContaining('hilisemat väljumist pole teada'),
      expect.stringContaining('graafiku järgi'),
    ])
    for (const r of rows) {
      expect(r.form).toBe('grid')
      // In this font all three fit beside their time, so each shares the first line with it.
      expect(r.destHeight, r.text).toBeLessThanOrEqual(r.lineHeight + 1)
      // The next time is as wide as the time itself; "graafiku järgi" adds no width.
      expect(r.nextWidth - r.figureWidth, r.text).toBeLessThanOrEqual(1)
      // The destination and the next time share the first line's baseline.
      expect(Math.abs(r.baselines[0] - r.baselines[1]), r.text).toBeLessThanOrEqual(1)
    }
  })

  for (const font of FONTS) {
    test(`${font}: at 390 pixels the 61-character destination breaks only between words`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await useFont(page, font)
      await open(page, 'stop live')
      expect(await destinationBreaks(page)).toEqual({ broken: [], sideways: false })
    })
  }

  /*
   * The longest unbreakable words among the real destinations are "Radarikeskus" (12 letters) and
   * "Paljassaare" (11). Beside a clock time, the widest next time, the row has the least room for
   * them. Root font 16 is a desktop or Android default, 17 the iPhone default, 19 and 21 the first
   * larger iPhone text steps. Whatever form the row takes, no word breaks inside unless it is wider
   * than the whole line, and the page never scrolls sideways.
   */
  for (const font of FONTS) {
    for (const { width, root } of [
      { width: 330, root: 16 },
      { width: 340, root: 16 },
      { width: 360, root: 16 },
      { width: 375, root: 17 },
      { width: 393, root: 17 },
      { width: 375, root: 19 },
      { width: 430, root: 21 },
    ]) {
      test(`${font}: at ${width} pixels with a ${root} pixel root font, a long one-word destination beside a clock time is never broken inside the word`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 })
        await mockSiri(page, [
          { line: '8', destination: 'Radarikeskus', inSeconds: 2 * 3600 },
          { line: '73', destination: 'Paljassaare', inSeconds: 3 * 3600, predicted: false },
          { line: '114', destination: 'Radarikeskus', inSeconds: 14 * 60 },
        ])
        await useFont(page, font, root)
        await page.goto(STOP)
        await expect(page.getByRole('list', { name: 'Väljumised' })).toHaveCount(1)
        await expect(page.locator('.departure-list > li')).toHaveCount(3)
        expect(await destinationBreaks(page)).toEqual({ broken: [], sideways: false })
      })
    }
  }

  test('when the longest word and the next time do not fit side by side, the time moves under the destination, at the same right edge', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockSiri(page, [
      { line: '21', destination: 'Landi', inSeconds: 150 },
      { line: '49', destination: 'Ülemistekaubanduskeskus', inSeconds: 3 * 3600 },
      { line: '8', destination: 'Zoo', inSeconds: 400 },
    ])
    await page.goto(STOP)
    await expect(page.locator('.departure-list > li')).toHaveCount(3)
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('.departure-list > li')].map((li) => {
        const r = li.getBoundingClientRect()
        const s = li.querySelector('.row-sentence')!.getBoundingClientRect()
        const dest = li.querySelector('.departure-destination')!
        const range = document.createRange()
        range.selectNodeContents(dest.firstChild!)
        const firstLine = range.getClientRects()[0]
        const next = li.querySelector('.departure-next')!.getBoundingClientRect()
        return {
          name: dest.textContent,
          form: getComputedStyle(li.querySelector('.departure-visual')!).display,
          timeBelow: next.top >= firstLine.bottom - 0.5,
          right: next.right,
          cover: [r.x - s.x, r.y - s.y, r.width - s.width, r.height - s.height].map(Math.abs),
        }
      }),
    )
    expect(rows.map((r) => [r.name, r.form, r.timeBelow])).toEqual([
      ['Landi', 'grid', false],
      ['Zoo', 'grid', false],
      ['Ülemistekaubanduskeskus', 'grid', true],
    ])
    const rights = rows.map((r) => r.right)
    expect(Math.max(...rights) - Math.min(...rights)).toBeLessThanOrEqual(1)
    for (const r of rows) for (const d of r.cover) expect(d).toBeLessThanOrEqual(1)
    expect(await destinationBreaks(page)).toEqual({ broken: [], sideways: false })
    const sentence = page.locator('.departure-list > li').nth(2).locator('.row-sentence')
    // On top for touch: the point in the middle of the moved time hits the spoken sentence.
    const hit = await page.locator('.departure-list > li').nth(2).locator('.departure-next').evaluate((el) => {
      const b = el.getBoundingClientRect()
      return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.className
    })
    expect(hit).toBe('row-sentence')
    await expect(sentence).toHaveText(/Buss 49 suunas Ülemistekaubanduskeskus, kell \d+:\d\d/)
  })
})

test.describe('17.14 check 8: targets of at least 44 by 44 pixels', () => {
  for (const state of ['home located', 'home search results', 'home stop list failed', 'stop live', 'manual'] as State[]) {
    test(state, async ({ page }) => {
      await open(page, state)
      for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 700 })
        for (const large of [false, true]) {
          await largeText(page, large)
          const small = await page.evaluate(() =>
            [...document.querySelectorAll('a, button')]
              // Links inside a sentence of the manual are inline text, which WCAG 2.5.8 exempts.
              .filter((el) => !el.closest('.manual p, .manual li'))
              .map((el) => ({ el, r: el.getBoundingClientRect() }))
              .filter(({ r }) => r.width < 44 - 0.01 || r.height < 44 - 0.01)
              .map(({ el, r }) => `${el.textContent} ${r.width}x${r.height}`),
          )
          expect(small, `${width} pixels, ${large ? '200 percent' : 'default'} text`).toEqual([])
        }
        await largeText(page, false)
      }
    })
  }
})

test.describe('17.14 checks 9 and 10: no sideways scrolling, nothing truncated', () => {
  for (const state of ALL_STATES) {
    test(state, async ({ page }) => {
      if (state === 'stop paused') test.setTimeout(90_000)
      await installVisibleText(page)
      await open(page, state)
      // 320 pixels with 200 percent text; then 320 CSS pixels at default text, which is what
      // 400 percent zoom of a 1280 pixel window gives (WCAG 1.4.10).
      for (const large of [true, false]) {
        await page.setViewportSize({ width: 320, height: 640 })
        await largeText(page, large)
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        expect(overflow, large ? '320 pixels, 200 percent text' : '1280 pixels at 400 percent zoom').toBeLessThanOrEqual(0)
      }
      const bad = await page.evaluate(() => {
        const out: string[] = []
        const allowedNowrap = '.departure-number, .time-figure, .visually-hidden'
        for (const el of document.querySelectorAll('body *')) {
          const cs = getComputedStyle(el)
          if (cs.textOverflow === 'ellipsis') out.push(`ellipsis on ${el.className}`)
          if (cs.whiteSpace === 'nowrap' && !el.matches(allowedNowrap) && !el.closest(allowedNowrap)) {
            if (el.textContent?.trim()) out.push(`nowrap on ${el.tagName} ${el.className}`)
          }
        }
        for (const el of (window as unknown as { __visibleText: () => Element[] }).__visibleText()) {
          const cs = getComputedStyle(el)
          if (['hidden', 'clip'].includes(cs.overflowX) || ['hidden', 'clip'].includes(cs.overflowY)) {
            out.push(`overflow hidden on ${el.tagName} ${el.className}`)
          }
        }
        return out
      })
      expect(bad).toEqual([])
    })
  }
})

test('17.14 check 12: manual paragraphs and lists are at most 34em of their own size wide', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await open(page, 'manual')
  const wide = await page.evaluate(() =>
    [...document.querySelectorAll('.manual p, .manual ul, .manual ol, .manual li')]
      .map((el) => ({ el, w: el.getBoundingClientRect().width, em: parseFloat(getComputedStyle(el).fontSize) }))
      .filter(({ w, em }) => w > 34 * em + 0.5)
      .map(({ el, w, em }) => `${el.tagName} ${w} > ${34 * em}`),
  )
  expect(wide).toEqual([])
  // The column is wide enough here that the limit is what holds the lines in.
  const longest = await page.locator('.manual p').first().evaluate((p) => p.getBoundingClientRect().width)
  expect(longest).toBeGreaterThan(400)
})

test.describe('17.14 check 13: a heading has at least one and a half times as much space above it as below it', () => {
  // The located first screen has no heading below the h1 since 13 December 2026.
  for (const state of ['home search results', 'manual'] as State[]) {
    test(state, async ({ page }) => {
      await open(page, state)
      const bad = await page.evaluate(() => {
        const boxes = [...document.querySelectorAll('main *, footer')]
          .filter((el) => !el.closest('.visually-hidden') && el.getClientRects().length > 0)
          .map((el) => ({ el, r: el.getBoundingClientRect() }))
          .filter(({ r }) => r.height > 0)
        const out: string[] = []
        const headings = [...document.querySelectorAll('main h2, main h3, main h4')]
        if (headings.length === 0) out.push('no headings found')
        for (const h of headings) {
          const hr = h.getBoundingClientRect()
          const others = boxes.filter(({ el }) => !el.contains(h) && !h.contains(el))
          const above = hr.top - Math.max(...others.filter(({ r }) => r.bottom <= hr.top + 0.5).map(({ r }) => r.bottom))
          const below = Math.min(...others.filter(({ r }) => r.top >= hr.bottom - 0.5).map(({ r }) => r.top)) - hr.bottom
          if (!(above >= 1.5 * below - 0.5)) out.push(`${h.tagName} "${h.textContent}": above ${above}, below ${below}`)
        }
        return out
      })
      expect(bad).toEqual([])
    })
  }
})

test.describe('the decorative mark (17.4.4 option B)', () => {
  test('is drawn above the first screen heading from this site, and not on other screens', async ({ page }) => {
    const responses: { url: string; status: number }[] = []
    page.on('response', (r) => {
      if (r.url().includes('/icons/')) responses.push({ url: r.url(), status: r.status() })
    })
    await open(page, 'home before location')
    const mark = await page.evaluate(() => {
      const before = getComputedStyle(document.querySelector('main')!, '::before')
      const h1 = document.querySelector('h1')!.getBoundingClientRect()
      return { content: before.content, image: before.backgroundImage, width: before.width, h1Left: h1.left }
    })
    expect(mark.content).toBe('""')
    expect(mark.image).toMatch(/^url\("http:\/\/localhost:\d+\/icons\/icon\.svg"\)$/)
    expect(mark.width).toBe('40px')
    await expect.poll(() => responses.filter((r) => r.url.endsWith('/icons/icon.svg')).map((r) => r.status)).toContain(200)
    // The heading is still the first thing in main's accessibility tree.
    expect((await page.locator('main').ariaSnapshot()).split('\n')[1]).toBe('  - heading "Lähimad peatused" [level=1]')

    await open(page, 'stop empty')
    const onStop = await page.evaluate(() => getComputedStyle(document.querySelector('main')!, '::before').content)
    expect(onStop).toBe('none')
  })
})
