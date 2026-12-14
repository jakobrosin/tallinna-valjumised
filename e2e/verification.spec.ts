import { readFileSync } from 'node:fs'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import {
  SEARCH_RESULTS,
  SEARCH_TOGGLE,
  SIRI_URL,
  openSearch,
  scriptGeolocation,
  siriBody,
  tallinnServiceSeconds,
  type MockDeparture,
} from './helpers.ts'

/**
 * Tester's verification of the DESIGN.md "proposed" items against the
 * built app (sections 3, 4, 7, 8 and the answers in section 15). Uses the
 * real public/stops.json (schema 4) and live-feed bodies in the real shape.
 * Every primary state is also audited with axe in light, dark and at a
 * 200 percent root font on a 320 pixel viewport (findings are soft, so one
 * run reports all of them).
 */

// ---------------------------------------------------------------- helpers

type StopRow = [string, string, string, number, number, [string, string][], string[], boolean, boolean, string]
const STOPS = (JSON.parse(readFileSync(new URL('../public/stops.json', import.meta.url), 'utf8')) as { stops: StopRow[] })
  .stops

/** Haversine with the same radius the app uses; written here independently. */
function metresBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6_371_008.8
  const rad = (d: number) => (d * Math.PI) / 180
  const h =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** DESIGN.md 7.1 distance wording, written from the design text, not from the code. */
function distanceWords(m: number, approximate: boolean): string {
  const step = approximate ? 100 : 10
  const rounded = Math.max(step, Math.round(m / step) * step)
  const core =
    rounded >= 1000 ? `${(Math.round(m / 100) / 10).toFixed(1).replace('.', ',')} kilomeetrit` : `${rounded} meetrit`
  return approximate ? `umbes ${core}` : core
}

/**
 * DESIGN.md 3.2 names for search results (no distance), written out by hand from stops.json.
 * Directions that were cut end with "ja teised" (decision D8), cut lines with "ja veel" (Jakob, 12 December 2026).
 */
const SEARCH_NAMES: Record<string, { before: string; lines: string }> = {
  '1280': {
    before: 'Vabaduse väljak, suunas Priisle, Kaubamaja, Seli ja teised',
    lines: 'trollid 81, 83, bussid 35, 40, 42, 67 ja veel',
  },
  '1282': { before: 'Vabaduse väljak, suunas Väike-Õismäe, Mustamäe, Kadaka', lines: 'trollid 81, 83, bussid 24, 24A, 42, 54' },
  '1288': { before: 'Vabaduse väljak, suunas Lennujaam, Kadriorg, Kopli ja teised', lines: 'trammid T1, T2, T3, T4, T5, T6' },
  '1289': { before: 'Vabaduse väljak, suunas Tondi, Vana-Lõuna, Pärnu mnt depoo', lines: 'trammid T2, T3, T4, T5, T6' },
  '3604': { before: 'Hobujaama, suunas Kopli, Tondi, Pärnu mnt depoo', lines: 'trammid T1, T2, T3, T4, T6' },
  '3605': { before: 'Hobujaama, suunas Kadriorg, Lennujaam, Suur-Paala', lines: 'trammid T1, T2, T3, T4, T6' },
  // Lines 8A, 34 and 44 end at this platform, so from December 2026 (schema 4) they are not listed: nobody can board them here.
  '3606': { before: 'Hobujaama, suunas Pelguranna, Männiku, Vana-Pääsküla', lines: 'bussid 1, 5, 35' },
  '1300': { before: 'Hobujaama, suunas P. Pinna', lines: 'buss 55' },
}

/** Records every non-empty status text with the page's (possibly fake) clock time. Call before goto. */
async function recordTimeline(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __said: { t: number; text: string }[] }
    w.__said = []
    let last = ''
    new MutationObserver(() => {
      const text = document.querySelector('[role="status"]')?.textContent ?? ''
      if (text !== last) w.__said.push({ t: Date.now(), text })
      last = text
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
}
async function timeline(page: Page) {
  return page.evaluate(() => (window as unknown as { __said: { t: number; text: string }[] }).__said)
}
async function said(page: Page) {
  return (await timeline(page)).map((s) => s.text).filter((s) => s !== '')
}

/** Lets a test hide and show the page as iOS does on lock and unlock. Call before goto. */
async function controllableVisibility(page: Page) {
  await page.addInitScript(() => {
    let hidden = false
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') })
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => hidden })
    ;(window as unknown as { __setHidden: (h: boolean) => void }).__setHidden = (h: boolean) => {
      hidden = h
      document.dispatchEvent(new Event('visibilitychange'))
    }
  })
}
async function setHidden(page: Page, hidden: boolean) {
  await page.evaluate((h) => (window as unknown as { __setHidden: (h: boolean) => void }).__setHidden(h), hidden)
}

/** Advances the fake clock in steps, with short real pauses so routed requests and renders happen. */
async function advance(page: Page, ms: number, step = 1000) {
  for (let done = 0; done < ms; done += step) {
    await page.clock.runFor(Math.min(step, ms - done))
    await page.waitForTimeout(15)
  }
}

/**
 * As advance, with a mouse movement before each step, as a person reading
 * the page makes; without it the stop page pauses after 15 minutes idle.
 */
async function advanceActive(page: Page, ms: number, step = 20_000) {
  for (let done = 0; done < ms; done += step) {
    await page.mouse.move(5 + ((done / step) % 50), 5)
    await page.clock.runFor(Math.min(step, ms - done))
    await page.waitForTimeout(15)
  }
}

interface FeedRow extends MockDeparture {
  /** False gives the feed's "no prediction" form (expected time -1). */
  predicted?: boolean
}
function feedBody(stopId: string, rows: FeedRow[]): string {
  const feed = tallinnServiceSeconds()
  const header = `Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,${feed},version20201024`
  if (rows.length === 0) return `${header}\n`
  const lines = rows.map(
    (d) =>
      `${d.mode ?? 'bus'},${d.line},${d.predicted === false ? -1 : feed + d.inSeconds},${feed + d.inSeconds},${d.destination},${d.inSeconds},Z`,
  )
  return [header, `stop,${stopId}`, ...lines, ''].join('\n')
}

/** axe in four presentations, plus a horizontal overflow check. Soft, so every state is reported. */
async function auditAll(page: Page, testInfo: TestInfo, state: string) {
  const original = page.viewportSize()
  const log: string[] = []
  for (const mode of [
    { name: 'light', scheme: 'light' as const, big: false },
    { name: 'dark', scheme: 'dark' as const, big: false },
    { name: 'light, 320 px, root font 200 percent', scheme: 'light' as const, big: true },
    { name: 'dark, 320 px, root font 200 percent', scheme: 'dark' as const, big: true },
  ]) {
    await page.emulateMedia({ colorScheme: mode.scheme })
    if (mode.big) {
      await page.setViewportSize({ width: 320, height: 640 })
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%'
      })
    }
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze()
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    const other = results.violations.filter((v) => !(v.impact === 'serious' || v.impact === 'critical'))
    const overflow = await page.evaluate(() => {
      const de = document.documentElement
      const wide: string[] = []
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const range = document.createRange()
        range.selectNodeContents(walker.currentNode)
        for (const r of range.getClientRects()) {
          if (r.right > de.clientWidth + 1) {
            wide.push(`"${(walker.currentNode.textContent ?? '').slice(0, 30)}" in ${walker.currentNode.parentElement?.tagName.toLowerCase()} ends at ${Math.round(r.right)} px`)
          }
        }
      }
      return { scroll: de.scrollWidth, client: de.clientWidth, wide: wide.slice(0, 5) }
    })
    log.push(
      `${state} [${mode.name}]: axe passes ${results.passes.length}, serious or critical ${serious.length}, minor ${other.length}` +
        `${other.length ? ` (${other.map((v) => `${v.id} ${v.impact}`).join('; ')})` : ''}; ` +
        `scrollWidth ${overflow.scroll} clientWidth ${overflow.client}`,
    )
    expect
      .soft(
        serious.map((v) => `${v.id} (${v.impact}): ${v.help} :: ${v.nodes.map((n) => n.html).join(' | ')}`),
        `${state} [${mode.name}] serious or critical axe violations`,
      )
      .toEqual([])
    expect.soft(overflow.scroll, `${state} [${mode.name}] horizontal overflow; wide: ${overflow.wide.join(', ')}`).toBeLessThanOrEqual(
      overflow.client,
    )
    if (mode.big) {
      await page.evaluate(() => {
        document.documentElement.style.fontSize = ''
      })
      if (original) await page.setViewportSize(original)
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
  console.log(log.join('\n'))
  await testInfo.attach(`axe ${state}`, { body: log.join('\n'), contentType: 'text/plain' })
}

/** Chrome's own computed name and role for an element, via the DevTools accessibility tree. */
async function chromeAx(page: Page, selector: string) {
  const cdp = await page.context().newCDPSession(page)
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 })
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector })
  const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })
  const self = nodes[0]
  await cdp.detach()
  return { role: String(self.role?.value), name: String(self.name?.value) }
}

// ---------------------------------------------------------------- 1. stop links

test.describe('1. stop links', () => {
  test('search results: name matches DESIGN.md 3.2 exactly, in Playwright and Chrome, and the visible parts say the same', async ({ page }, testInfo) => {
    await page.goto('/')
    const search = await openSearch(page)
    const report: string[] = []
    for (const query of ['Vabaduse väljak', 'Hobujaama']) {
      await search.fill(query)
      const list = page.getByRole('list', SEARCH_RESULTS)
      await expect(list.getByRole('link').first()).toBeVisible()
      for (const [id, want] of Object.entries(SEARCH_NAMES)) {
        if (!want.before.startsWith(query)) continue
        const link = list.locator(`a[data-stop-id="${id}"]`)
        const expected = `${want.before}, ${want.lines}`
        await expect.soft(link, `stop ${id}`).toHaveAccessibleName(expected)
        const chrome = await chromeAx(page, `a[data-list="search"][data-stop-id="${id}"]`)
        const innerText = await link.evaluate((el) => (el as HTMLElement).innerText)
        report.push(`stop ${id}\n  Chrome name: ${chrome.name}\n  innerText: ${JSON.stringify(innerText)}`)
        expect.soft(chrome.role).toBe('link')
        expect.soft(chrome.name, `Chrome name for ${id}`).toBe(expected)
        // The visible lines, joined with commas, are the label (Label in Name).
        expect.soft(innerText.split(/\s*\n\s*/).join(', '), `visible lines for ${id}`).toBe(expected)
        expect.soft(chrome.name).not.toContain('·')
        expect.soft(chrome.name).not.toMatch(/ ,|,,|\s{2}/)
        // One element: the visible parts are one wrapper hidden from assistive technology; nothing focusable inside.
        expect.soft(await link.locator('[aria-hidden="true"]').count()).toBe(1)
        expect.soft(await link.locator('.visually-hidden, .line-end-comma, [tabindex], a, button').count()).toBe(0)
      }
    }
    console.log(report.join('\n'))
    await testInfo.attach('stop link names', { body: report.join('\n'), contentType: 'text/plain' })
    await expect(page.locator('main')).not.toContainText('·')
  })

  test('nearby list: distance in the right place and rounded per 7.1; one Tab stop per link', async ({ page }) => {
    const here = { latitude: 59.4373, longitude: 24.7581 } // beside Hobujaama
    await scriptGeolocation(page, [{ ...here, accuracy: 20 }])
    await page.goto('/')
    const button = page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })
    await button.click()
    const list = page.getByRole('list', { name: 'Lähimad peatused' })
    await expect(list.getByRole('link').first()).toBeVisible()
    const links = list.getByRole('link')
    const n = await links.count()
    const lines: string[] = []
    for (let i = 0; i < n; i++) {
      const link = links.nth(i)
      const id = (await link.getAttribute('data-stop-id')) ?? ''
      const row = STOPS.find((r) => r[0] === id)!
      const dist = distanceWords(metresBetween(here.latitude, here.longitude, row[3], row[4]), false)
      const chrome = await chromeAx(page, `a[data-list="nearby"][data-stop-id="${id}"]`)
      lines.push(`${i + 1}. ${chrome.name}`)
      expect.soft(chrome.name, `distance for ${id}`).toContain(`, ${dist}`)
      const want = SEARCH_NAMES[id]
      if (want) expect.soft(chrome.name, `full name for ${id}`).toBe(`${want.before}, ${dist}, ${want.lines}`)
      const inner = await link.evaluate((el) => (el as HTMLElement).innerText.split(/\s*\n\s*/).join(', '))
      expect.soft(inner, `visible lines for ${id}`).toBe(chrome.name)
    }
    console.log(`Nearby list from beside Hobujaama, ${n} links:\n${lines.join('\n')}`)

    // Tab from the button (now "Uuenda asukohta") reaches the closed search disclosure, then walks each
    // link once; after the list comes only the footer's link to the manual.
    await page.getByRole('button', { name: 'Uuenda asukohta' }).focus()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', SEARCH_TOGGLE)).toBeFocused()
    for (let i = 0; i < n; i++) {
      await page.keyboard.press('Tab')
      await expect(links.nth(i)).toBeFocused()
    }
    await page.keyboard.press('Tab')
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Kasutusjuhend' })).toBeFocused()
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement === document.body || document.activeElement === null)).toBe(true)
  })
})

// ---------------------------------------------------------------- 2. search announcements

async function typeSlowly(page: Page, text: string, gapMs = 200) {
  for (const ch of text) {
    await page.keyboard.type(ch)
    await page.clock.runFor(gapMs)
  }
}

test.describe('2. search announcements with a fake clock', () => {
  test('one announcement about 800 ms after the last key; none while typing; none for an unchanged count; again on Enter', async ({
    page,
  }) => {
    await recordTimeline(page)
    await page.clock.install()
    await page.goto('/')
    await expect(page.getByRole('button', SEARCH_TOGGLE)).toBeVisible()
    await page.evaluate(() => ((window as unknown as { __marker: boolean }).__marker = true))
    const search = await openSearch(page)
    await page.clock.pauseAt(Date.now() + 5000)

    // "Vabaduse", one key every 200 ms: nothing during typing.
    await typeSlowly(page, 'Vabadus')
    await page.keyboard.type('e')
    await page.evaluate(() => Date.now()) // the last key
    expect(await said(page), 'during typing').toEqual([])
    // Step 10 ms at a time with a real pause so React renders between steps.
    let shownAt = -1
    for (let elapsed = 10; elapsed <= 1500; elapsed += 10) {
      await page.clock.runFor(10)
      await page.waitForTimeout(5)
      if ((await said(page)).length > 0) {
        shownAt = elapsed
        break
      }
    }
    console.log(`Vabaduse: first status text ${shownAt} ms after the last key (10 ms resolution): ${JSON.stringify(await said(page))}`)
    expect(await said(page)).toEqual(['12 peatust leitud.'])
    expect(shownAt, 'shown about 800 ms after the last key (800 + the 150 ms announcer gap)').toBeGreaterThanOrEqual(800)
    expect(shownAt).toBeLessThanOrEqual(1000)

    // " v" keeps the count at 12: not announced again.
    await typeSlowly(page, ' v')
    await page.clock.runFor(3000)
    expect(await said(page), 'unchanged count').toEqual(['12 peatust leitud.'])

    // Enter repeats it, no page load, focus stays (this describe is desktop: see below for touch).
    await page.keyboard.press('Enter')
    await page.clock.runFor(300)
    expect(await said(page)).toEqual(['12 peatust leitud.', '12 peatust leitud.'])
    expect(await page.evaluate(() => (window as unknown as { __marker?: boolean }).__marker)).toBe(true)
    await expect(page).toHaveURL(/\/$/)

    // "tee": the truncation sentence, once.
    await search.fill('')
    await page.clock.runFor(1000)
    await typeSlowly(page, 'tee')
    await page.clock.runFor(1200)
    await page.clock.runFor(20_000)
    // "t" and "te" are under three characters and say nothing (decision D5).
    expect(await said(page)).toEqual(['12 peatust leitud.', '12 peatust leitud.', 'Üle 20 peatuse leitud, näitan esimesed 20 peatust.'])
    await page.keyboard.press('Enter')
    await page.clock.runFor(300)
    expect((await said(page)).at(-1)).toBe('Üle 20 peatuse leitud, näitan esimesed 20 peatust.')
    expect(await said(page)).toHaveLength(4)
  })

  test.describe('desktop keyboard (fine pointer)', () => {
    test.use({ hasTouch: false, isMobile: false, viewport: { width: 1280, height: 800 } })
    test('Enter keeps focus in the field and does not reload', async ({ page }) => {
      await recordTimeline(page)
      await page.goto('/')
      await page.evaluate(() => ((window as unknown as { __marker: boolean }).__marker = true))
      const search = await openSearch(page)
      await search.fill('Vabaduse')
      await expect(page.getByRole('status')).toHaveText('12 peatust leitud.')
      await search.press('Enter')
      await expect.poll(() => said(page)).toEqual(['12 peatust leitud.', '12 peatust leitud.'])
      await expect(search).toBeFocused()
      expect(await page.evaluate(() => (window as unknown as { __marker?: boolean }).__marker)).toBe(true)
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(false)
    })
  })

  test('touch profile with no on-screen keyboard showing: Enter repeats the count and keeps focus in the field', async ({ page }) => {
    await recordTimeline(page)
    await page.goto('/')
    const search = await openSearch(page)
    await search.fill('Vabaduse')
    await expect(page.getByRole('status')).toHaveText('12 peatust leitud.')
    await search.press('Enter')
    await expect.poll(() => said(page)).toEqual(['12 peatust leitud.', '12 peatust leitud.'])
    // A coarse pointer alone no longer blurs (plan item 2.8): an iPhone with a hardware keyboard keeps focus.
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
    await expect(search).toBeFocused()
  })

  for (const variant of [
    { name: 'search count fires 100 ms before the location sentence would show', typeAt: 2250 },
    { name: 'search count fires 50 ms after the location sentence shows', typeAt: 2400 },
    { name: 'search count fires 550 ms after the location sentence shows', typeAt: 2900 },
    { name: 'location sentence fires 550 ms after the search count shows', typeAt: 1500 },
  ]) {
    test(`location and search in the same second: ${variant.name}`, async ({ page }) => {
      // Geolocation that answers after 3 s, as a phone often does.
      await page.addInitScript(() => {
        navigator.geolocation.getCurrentPosition = (success) => {
          setTimeout(
            () =>
              success({
                coords: { latitude: 59.4339, longitude: 24.7442, accuracy: 20, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
                timestamp: Date.now(),
              } as GeolocationPosition),
            3000,
          )
        }
      })
      await recordTimeline(page)
      await page.clock.install()
      await page.goto('/')
      await expect(page.getByRole('button', SEARCH_TOGGLE)).toBeVisible()
      await page.clock.pauseAt(Date.now() + 2000)
      const t0 = await page.evaluate(() => Date.now())
      await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
      await page.clock.runFor(variant.typeAt)
      await openSearch(page)
      await page.keyboard.type('tee')
      // 10 ms steps with a real pause so React renders between steps. The
      // window covers the 3 s hold a search count keeps after a location sentence.
      for (let i = 0; i < 600; i++) {
        await page.clock.runFor(10)
        await page.waitForTimeout(3)
      }
      const tl = await timeline(page)
      const pretty = tl.map((s) => `${s.t - t0} ms ${JSON.stringify(s.text)}`).join('; ')
      console.log(`${variant.name}: ${pretty}`)
      const texts = tl.map((s) => s.text).filter((s) => s !== '')
      const shown = (prefix: string) => {
        const i = tl.findIndex((s) => s.text.startsWith(prefix))
        return i < 0 ? 'never shown' : tl[i + 1] ? `${tl[i + 1].t - tl[i].t} ms` : 'still showing'
      }
      console.log(`  location sentence: ${shown('8 lähedal')}; search sentence: ${shown('Üle 20')}`)
      expect.soft(texts, 'location sentence must reach the status region').toContain('8 lähedal asuvat peatust leitud.')
      expect.soft(texts, 'search sentence must reach the status region').toContain('Üle 20 peatuse leitud, näitan esimesed 20 peatust.')
      const loc = tl.findIndex((s) => s.text.startsWith('8 lähedal'))
      if (loc >= 0 && tl[loc + 1]) {
        expect.soft(tl[loc + 1].t - tl[loc].t, 'location sentence replaced within a second').toBeGreaterThanOrEqual(1000)
      }
    })
  }
})

// ---------------------------------------------------------------- 3. stop page

const FORMS: FeedRow[] = [
  { mode: 'tram', line: 'T4', destination: 'Lennujaam', inSeconds: 45 },
  { mode: 'tram', line: 'T4', destination: 'Lennujaam', inSeconds: 540 },
  { line: '21', destination: 'Landi', inSeconds: 170 },
  { line: '21', destination: 'Landi', inSeconds: 1010 },
  { line: '8', destination: 'Zoo', inSeconds: 400 },
  { line: '36', destination: 'Reisisadam', inSeconds: 600, predicted: false },
  { line: '36', destination: 'Reisisadam', inSeconds: 1200, predicted: false },
  { line: '49', destination: 'Muuga', inSeconds: 4000 },
  { line: '49', destination: 'Muuga', inSeconds: 7600 },
  { mode: 'ferry', line: '99', destination: 'Pirita', inSeconds: 300 },
  { mode: 'ferry', line: '99', destination: 'Pirita', inSeconds: 1500 },
]

test.describe('3. stop page', () => {
  test('title, identity line, no level-two heading, the named list and every sentence form', async ({ page }, testInfo) => {
    await page.route(SIRI_URL, (route) =>
      route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body: feedBody('3605', FORMS) }),
    )
    await page.goto('/stop/3605')
    const list = page.getByRole('list', { name: 'Väljumised' })
    await expect(list).toBeVisible()
    // Two directions in the title (decision D8).
    await expect(page).toHaveTitle('Hobujaama, suunas Kadriorg, Lennujaam – Tallinna väljumised')
    await expect(page.locator('.update-status')).toHaveText('Suunas Kadriorg, Lennujaam, Suur-Paala. Reaalajas. Uuendatud just praegu.')
    await expect(page.getByRole('heading')).toHaveCount(1)
    await expect(page.locator('h2')).toHaveCount(0)
    expect(await list.getAttribute('role')).toBe('list')
    expect(await page.locator('[aria-live]').count()).toBe(1)
    expect(await list.evaluate((el) => el.closest('[aria-live],[role=status]'))).toBeNull()
    // The spoken region is the last element of main, after the list; after Refresh comes only a
    // visible copy hidden from assistive technology, then the list (12 December 2026, replacing D4's placement).
    expect(
      await page.evaluate(() => {
        const refresh = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Uuenda')!
        const region = document.querySelector('[role=status]')!
        const list = document.querySelector('.departure-list')!
        const echo = refresh.parentElement?.nextElementSibling
        return [
          echo?.classList.contains('status-echo') && echo.getAttribute('aria-hidden') === 'true',
          echo?.nextElementSibling === list,
          document.querySelector('main')?.lastElementChild === region,
        ]
      }),
    ).toEqual([true, true, true])
    // The open announcement names the first departure once (decision D2).
    await expect(page.getByRole('status')).toHaveText('Tramm T4 suunas Lennujaam, väljub kohe.')

    const sentences = await list.locator('.row-sentence').allTextContents()
    console.log('Row sentences:\n' + sentences.join('\n'))
    const clock = /kell (?:\d|1\d|2[0-3]):[0-5]\d/.source
    const want: [string, RegExp][] = [
      ['live, imminent', /^Tramm T4 suunas Lennujaam, kohe, seejärel 9 minuti pärast\.$/],
      ['live, two arrivals', /^Buss 21 suunas Landi, 3 minuti pärast, seejärel 17 minuti pärast\.$/],
      ['single', /^Buss 8 suunas Zoo, 7 minuti pärast, hilisemat väljumist pole teada\.$/],
      ['schedule only (DESIGN 4.2 wording)', /^Buss 36 suunas Reisisadam, graafiku järgi 10 minuti pärast, seejärel 20 minuti pärast\.$/],
      ['clock', new RegExp(`^Buss 49 suunas Muuga, ${clock}, seejärel ${clock}\\.$`)],
      ['unknown mode', /^Liin 99 suunas Pirita, 5 minuti pärast, seejärel 25 minuti pärast\.$/],
    ]
    for (const [name, re] of want) expect.soft(sentences.some((s) => re.test(s)), `${name}: ${re}`).toBe(true)

    // What assistive technology gets per row: the sentence only.
    const snapshot = await list.ariaSnapshot()
    console.log('ARIA snapshot of the list:\n' + snapshot)
    const items = list.getByRole('listitem')
    const count = await items.count()
    for (let i = 0; i < count; i++) {
      const item = items.nth(i)
      await expect.soft(item.locator(':scope > div')).toHaveAttribute('aria-hidden', 'true')
      const chrome = await page.evaluate((i) => {
        const li = document.querySelectorAll('.departure-list > li')[i]
        return li.querySelector('.row-sentence')!.textContent
      }, i)
      // The sentence covers the whole row, position and size.
      const rowBox = (await item.boundingBox())!
      const sBox = (await item.locator('.row-sentence').boundingBox())!
      for (const k of ['x', 'y', 'width', 'height'] as const) {
        expect.soft(Math.abs(rowBox[k] - sBox[k]), `row ${i + 1} ${k}: row ${rowBox[k]} sentence ${sBox[k]}`).toBeLessThanOrEqual(1)
      }
      expect.soft(snapshot).toContain(`listitem: ${chrome}`)
    }
    // Visible block wording per DESIGN 4.2.
    const visible = await list.locator('.departure-visual').allInnerTexts()
    console.log('Visible rows:\n' + visible.map((v) => v.replace(/\n/g, ' ')).join('\n'))
    expect.soft(visible.join('\n')).not.toMatch(/Nüüd|Järgmine|Seejärel:|Graafikujärgne/)
    await auditAll(page, testInfo, 'stop page, live')
  })

  test('a stop with neither directions nor lines: title and status only', async ({ page }) => {
    await page.route(SIRI_URL, (route) => route.fulfill({ status: 200, body: feedBody('164533', []) }))
    await page.goto('/stop/164533')
    await expect(page).toHaveTitle('Radarikeskus – Tallinna väljumised')
    await expect(page.locator('.update-status')).toHaveText('Reaalajas. Uuendatud just praegu.')
    await expect(page.getByText('Lähiajal väljumisi ei ole.')).toBeVisible()
  })
})

// ---------------------------------------------------------------- 4. stale

test.describe('4. stale behaviour with a fake clock', () => {
  test('a hanging request goes stale after 45 s, rows freeze and drop, one lost and one restored announcement', async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000)
    // axe needs real timers; a paused clock would hang it.
    const audit = async (state: string) => {
      await page.clock.resume()
      await auditAll(page, testInfo, state)
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)
    }
    let mode: 'ok' | 'hang' = 'ok'
    const rows: FeedRow[] = [
      { mode: 'tram', line: 'T4', destination: 'Lennujaam', inSeconds: 100 },
      { line: '21', destination: 'Landi', inSeconds: 300 },
      { line: '21', destination: 'Landi', inSeconds: 1140 },
    ]
    let requests = 0
    await page.route(SIRI_URL, (route) => {
      requests++
      if (mode === 'hang') return // never answered
      return route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body: feedBody('3605', rows) })
    })
    await recordTimeline(page)
    await page.clock.install()
    await page.goto('/stop/3605')
    const list = page.getByRole('list', { name: 'Väljumised' })
    await expect(list).toBeVisible()
    mode = 'hang'
    await page.clock.pauseAt(Date.now() + 1000)
    const success = await page.evaluate(() => Date.now()) // upper bound of the last good response
    const status = page.locator('.update-status')
    let flipAt = -1
    for (let s = 1; s <= 60; s++) {
      await page.clock.runFor(1000)
      await page.waitForTimeout(10)
      if (/Andmed on aegunud/.test((await status.textContent()) ?? '')) {
        flipAt = (await page.evaluate(() => Date.now())) - success
        break
      }
    }
    console.log(`status turned stale about ${flipAt} ms after the last good response (+ up to 1 s of real load time); requests so far ${requests}`)
    expect(flipAt).toBeGreaterThan(44_000)
    expect(flipAt).toBeLessThanOrEqual(52_000)
    const hhmm = await page.evaluate(
      (ms) => new Intl.DateTimeFormat('et-EE', { timeZone: 'Europe/Tallinn', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(ms),
      success - 1000,
    )
    await expect(status).toHaveText(`Suunas Kadriorg, Lennujaam, Suur-Paala. Andmed on aegunud. Uuendatud kell ${hhmm}.`)
    const sentences = await list.locator('.row-sentence').allTextContents()
    console.log('stale rows:\n' + sentences.join('\n'))
    for (const s of sentences) expect.soft(s).toMatch(/^Aegunud\. .+, plaani järgi kell \d{1,2}:\d\d, (seejärel kell \d{1,2}:\d\d|hilisemat väljumist pole teada)\.$/)
    const visible = await list.locator('.departure-times').allInnerTexts()
    for (const v of visible) expect.soft(v.replace(/\s+/g, ' ')).toMatch(/^Aegunud\. Plaani järgi kell \d{1,2}:\d\d, (seejärel kell|hilisemat)/)
    await audit('stop page, stale')

    // Frozen: a minute later the Landi row is identical; the tram (100 s) has gone (more than 30 s past).
    const landiBefore = sentences.find((s) => s.includes('Landi'))
    await advance(page, 90_000)
    const after = await list.locator('.row-sentence').allTextContents()
    expect(after.find((s) => s.includes('Landi'))).toBe(landiBefore)
    expect(after.some((s) => s.includes('Lennujaam')), 'tram row dropped after 130 s').toBe(false)

    // All gone: 1140 + 30 s.
    await advanceActive(page, 1100_000)
    await expect(page.getByText('Viimati teada olnud väljumised on juba möödas.')).toBeVisible()
    await expect(list).toHaveCount(0)
    await expect(page.getByText('Lähiajal väljumisi ei ole.')).toHaveCount(0)
    await audit('stop page, stale with nothing left')
    const opened = (await said(page))[0]
    expect(opened).toMatch(/^Tramm T4 suunas Lennujaam, väljub 2 minuti pärast\.$/)
    expect(await said(page)).toEqual([opened, 'Reaalajas andmed pole enam saadaval.'])

    // Recovery: one "taas saadaval". After this many failures the app waits
    // 120 s between tries (back-off cap, plus up to 10 percent spread).
    mode = 'ok'
    await advanceActive(page, 150_000, 1000)
    await expect(list).toBeVisible()
    await expect(status).toHaveText(/Reaalajas\. Uuendatud just praegu\.$/)
    await advanceActive(page, 60_000, 1000)
    console.log('announcements:', JSON.stringify(await said(page)), 'requests:', requests)
    expect(await said(page)).toEqual([opened, 'Reaalajas andmed pole enam saadaval.', 'Reaalajas andmed on taas saadaval.'])
  })

  test('hidden for two minutes: stale form at once on return, nothing announced, live again when the refresh lands', async ({
    page,
  }) => {
    const gate: { release: (() => void) | null } = { release: null }
    let mode: 'ok' | 'hold' = 'ok'
    await page.route(SIRI_URL, async (route) => {
      const body = feedBody('3605', [
        { line: '21', destination: 'Landi', inSeconds: 600 },
        { line: '21', destination: 'Landi', inSeconds: 1500 },
      ])
      if (mode === 'hold') await new Promise<void>((resolve) => (gate.release = resolve))
      await route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body })
    })
    await controllableVisibility(page)
    await recordTimeline(page)
    await page.clock.install()
    await page.goto('/stop/3605')
    const list = page.getByRole('list', { name: 'Väljumised' })
    await expect(list).toBeVisible()
    await page.clock.pauseAt(Date.now() + 1000)
    await setHidden(page, true)
    await advance(page, 120_000, 10_000)
    mode = 'hold'
    await setHidden(page, false)
    await page.waitForTimeout(100)
    const status = page.locator('.update-status')
    const atOnce = { status: await status.textContent(), row: await list.locator('.row-sentence').first().textContent() }
    console.log('on return, before the refresh lands:', JSON.stringify(atOnce))
    expect.soft(atOnce.status).toMatch(/Andmed on aegunud\. Uuendatud kell/)
    expect.soft(atOnce.row).toMatch(/^Aegunud\. Buss 21 suunas Landi, plaani järgi kell/)
    await expect.poll(() => gate.release !== null).toBe(true)
    gate.release!()
    await expect(status).toHaveText(/Reaalajas\. Uuendatud just praegu\.$/)
    await advance(page, 5000)
    // Only the open announcement from when the page loaded (decision D2).
    const opened = await said(page)
    expect(opened).toHaveLength(1)
    expect(opened[0]).toMatch(/^Buss 21 suunas Landi, väljub 10 minuti pärast\.$/)

    // Hidden two minutes and the refresh succeeds at once: still nothing.
    mode = 'ok'
    await setHidden(page, true)
    await advance(page, 120_000, 10_000)
    await setHidden(page, false)
    await expect(status).toHaveText(/Reaalajas\. Uuendatud just praegu\.$/)
    await advance(page, 20_000)
    expect(await said(page)).toEqual(opened)
  })
})

// ---------------------------------------------------------------- 5. refresh

test.describe('5. Refresh', () => {
  test('success, slow success pressed twice, empty, offline: one sentence each, focus stays, never disabled', async ({
    page,
    context,
  }, testInfo) => {
    let rows: FeedRow[] = FORMS
    let delay = 0
    // A routed request answers even while the context is offline; this decides whether the network works.
    let reachable = true
    await page.route(SIRI_URL, async (route) => {
      if (!reachable) return route.abort('internetdisconnected')
      if (delay) await new Promise((r) => setTimeout(r, delay))
      await route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body: feedBody('3605', rows) })
    })
    await recordTimeline(page)
    await page.goto('/stop/3605')
    const list = page.getByRole('list', { name: 'Väljumised' })
    await expect(list).toBeVisible()
    const refresh = page.getByRole('button', { name: 'Uuenda' })

    await refresh.click()
    await expect(page.getByRole('status')).toHaveText('Tramm T4 suunas Lennujaam, väljub kohe. Uuendatud.')
    await expect(refresh).toBeFocused()

    // Slow request, pressed twice: never disabled, one sentence.
    delay = 1500
    await refresh.press('Enter')
    await page.waitForTimeout(200)
    const during = await refresh.evaluate((b) => ({
      disabled: (b as HTMLButtonElement).disabled,
      ariaDisabled: b.getAttribute('aria-disabled'),
      label: b.textContent,
    }))
    console.log('Refresh while pending:', JSON.stringify(during))
    expect(during).toEqual({ disabled: false, ariaDisabled: null, label: 'Uuenda' })
    await refresh.press('Enter')
    await page.waitForTimeout(2500)
    await expect(refresh).toBeFocused()
    delay = 0

    rows = [{ line: '21', destination: 'Landi', inSeconds: 170 }]
    await refresh.click()
    await expect(page.getByRole('status')).toHaveText('Buss 21 suunas Landi, väljub 3 minuti pärast. Uuendatud.')

    rows = []
    await refresh.click()
    await expect(page.getByRole('status')).toHaveText('Lähiajal väljumisi ei ole. Uuendatud.')
    await expect(page.getByText('Lähiajal väljumisi ei ole.', { exact: true })).toBeVisible()
    await auditAll(page, testInfo, 'stop page, no departures')

    reachable = false
    await context.setOffline(true)
    await page.waitForTimeout(400)
    // Refresh tries the network; the offline sentence follows its failure while the flag says offline.
    await refresh.click()
    await expect(page.getByRole('status')).toHaveText('Oled võrguühenduseta. Väljumisi ei saa praegu uuendada.')
    await expect(refresh).toBeFocused()
    await auditAll(page, testInfo, 'stop page, offline with data')
    await context.setOffline(false)
    const all = await said(page)
    console.log('Refresh announcements:', JSON.stringify(all))
    const automatic = all.filter((s) => s.startsWith('Reaalajas'))
    expect(all.filter((s) => s === 'Tramm T4 suunas Lennujaam, väljub kohe. Uuendatud.')).toHaveLength(2)
    expect(all).toContain('Oled võrguühenduseta. Väljumisi ei saa praegu uuendada.')
    console.log('automatic sentences during this test:', JSON.stringify(automatic))
  })

  test('first load fails and offline without data: audited', async ({ page, context }, testInfo) => {
    await page.route(SIRI_URL, (route) => route.fulfill({ status: 503, body: 'down' }))
    await page.goto('/stop/3605')
    await expect(page.locator('.update-status')).toHaveText(
      /Reaalajas väljumised pole praegu saadaval\. Proovin automaatselt uuesti\.$/,
    )
    await auditAll(page, testInfo, 'stop page, unavailable')
    await context.setOffline(true)
    await expect(page.locator('.update-status')).toHaveText(/Oled võrguühenduseta\. Väljumised ilmuvad, kui ühendus taastub\.$/)
    await auditAll(page, testInfo, 'stop page, offline without data')
    await context.setOffline(false)
  })
})

// ---------------------------------------------------------------- 6. location

test.describe('6. location', () => {
  const cases = [
    { code: 1 as const, text: 'Asukoha kasutamine on keelatud. Otsi peatust nime järgi või luba asukoht brauseri seadetes.' },
    { code: 2 as const, text: 'Asukohta ei õnnestunud määrata. Proovi uuesti või otsi peatust nime järgi.' },
    { code: 3 as const, text: 'Asukoha määramine võttis liiga kaua aega. Proovi uuesti või otsi peatust nime järgi.' },
  ]
  for (const c of cases) {
    test(`error code ${c.code}: text, one announcement, focus on the button, button described by the error`, async ({ page }, testInfo) => {
      await scriptGeolocation(page, [{ error: c.code }])
      await recordTimeline(page)
      await page.goto('/')
      const button = page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })
      await button.click()
      await expect(page.getByRole('status')).toHaveText(c.text)
      await expect(button).toBeFocused()
      await expect(button).toHaveAccessibleDescription(c.text)
      await expect(page.locator('.inline-error')).toHaveText(c.text)
      await page.waitForTimeout(500)
      expect(await said(page)).toEqual([c.text])
      await auditAll(page, testInfo, `home, location error ${c.code}`)
      // The search still works, and its field is described by the hint only.
      await expect(await openSearch(page)).toHaveAccessibleDescription(
        'Sisesta osa peatuse nimest, näiteks „Vabaduse“ või „tee“.',
      )
      expect(await said(page)).toEqual([c.text])
    })
  }

  test('approximate (accuracy 900): no notice, umbes and 100 m rounding, extended announcement; failed update keeps the list', async ({
    page,
  }, testInfo) => {
    const here = { latitude: 59.4339, longitude: 24.7442 }
    await scriptGeolocation(page, [{ ...here, accuracy: 900 }, { error: 2 }])
    await recordTimeline(page)
    await page.goto('/')
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
    const list = page.getByRole('list', { name: 'Lähimad peatused' })
    await expect(list.getByRole('link').first()).toBeVisible()
    await expect(page.getByRole('status')).toHaveText('8 lähedal asuvat peatust leitud. Asukoht on ligikaudne.')
    const links = list.getByRole('link')
    const names: string[] = []
    for (let i = 0; i < (await links.count()); i++) {
      const link = links.nth(i)
      const id = (await link.getAttribute('data-stop-id')) ?? ''
      const row = STOPS.find((r) => r[0] === id)!
      const want = distanceWords(metresBetween(here.latitude, here.longitude, row[3], row[4]), true)
      const name = (await chromeAx(page, `a[data-list="nearby"][data-stop-id="${id}"]`)).name
      names.push(name)
      expect.soft(name, `stop ${id}`).toContain(`, ${want}`)
    }
    console.log('Approximate nearby names:\n' + names.join('\n'))
    // No notice paragraph since 12 December 2026 and no list heading since 13 December (Jakob):
    // the list stands alone in its section.
    await expect(page.getByText('Asukoht on ligikaudne, seega')).toHaveCount(0)
    expect(await list.evaluate((el) => el.parentElement?.children.length === 1)).toBe(true)
    await expect(page.locator('main h2')).toHaveCount(0)
    await auditAll(page, testInfo, 'home, approximate location')

    const update = page.getByRole('button', { name: 'Uuenda asukohta' })
    await update.click()
    const failText = 'Asukohta ei õnnestunud uuendada. Lähimad peatused on eelmise asukoha järgi.'
    await expect(page.getByRole('status')).toHaveText(failText)
    await expect(update).toBeFocused()
    await expect(links).toHaveCount(8)
    expect(await said(page)).toEqual(['8 lähedal asuvat peatust leitud. Asukoht on ligikaudne.', failText])
    await auditAll(page, testInfo, 'home, failed location update')
  })

  test('accuracy exactly 100 is not approximate (decision D9)', async ({ page }) => {
    await scriptGeolocation(page, [{ latitude: 59.4339, longitude: 24.7442, accuracy: 100 }])
    await page.goto('/')
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
    await expect(page.getByRole('status')).toHaveText('8 lähedal asuvat peatust leitud.')
    await expect(page.getByText('Asukoht on ligikaudne, seega')).toHaveCount(0)
  })

  test('other home states audited: cold open with search closed and open, search results, truncated, no results', async ({
    page,
  }, testInfo) => {
    await page.goto('/')
    await expect(page.getByRole('button', SEARCH_TOGGLE)).toHaveAttribute('aria-expanded', 'false')
    await auditAll(page, testInfo, 'home, cold open, search closed')
    const search = await openSearch(page)
    await expect(page.getByRole('button', SEARCH_TOGGLE)).toHaveAttribute('aria-expanded', 'true')
    await auditAll(page, testInfo, 'home, cold open, search open and empty')
    await search.fill('Vabaduse')
    await expect(page.getByRole('status')).toHaveText('12 peatust leitud.')
    await expect(page.getByRole('heading', { level: 2, name: '12 peatust leitud' })).toBeVisible()
    await auditAll(page, testInfo, 'home, search results')
    await search.fill('tee')
    await expect(page.getByRole('heading', { level: 2, name: 'Üle 20 peatuse leitud' })).toBeVisible()
    await expect(page.getByText('Näitan esimesed 20 peatust. Täpsusta otsingut.')).toBeVisible()
    await auditAll(page, testInfo, 'home, truncated search')
    await search.fill('zzqq')
    await expect(page.getByRole('status')).toHaveText('Selle nimega peatust ei leitud.')
    await auditAll(page, testInfo, 'home, no search results')
  })

  test('stop list failed: the first screen and a stop address with "Proovi uuesti", audited', async ({ page }, testInfo) => {
    await page.route('**/stops.json', (route) => route.fulfill({ status: 503, body: 'down' }))
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Proovi uuesti' })).toBeVisible()
    await auditAll(page, testInfo, 'home, stop list failed')
    await page.goto('/stop/3605')
    await expect(page.getByRole('heading', { level: 1, name: 'Peatuste nimekirja ei õnnestunud laadida.' })).toBeVisible()
    await page.getByRole('button', { name: 'Proovi uuesti' }).click()
    await expect(page.getByRole('status')).toHaveText('Peatuste nimekirja ei õnnestunud laadida.')
    await auditAll(page, testInfo, 'stop address, stop list failed')
  })

  test('footer with the build date on both screens, written out without leading zeros (decision D10)', async ({ page }, testInfo) => {
    // The app name first, since there is no banner before the heading (12 December 2026), then the date.
    const date =
      /^Tallinna väljumised\. Versioon [1-9]\d?\. (jaanuar|veebruar|märts|aprill|mai|juuni|juuli|august|september|oktoober|november|detsember) \d{4}$/
    await page.route(SIRI_URL, (route) => route.fulfill({ status: 200, body: feedBody('3605', FORMS) }))
    await page.goto('/')
    const footer = page.getByRole('contentinfo')
    // The link to the manual comes first (12 December 2026), then the name and the date.
    await expect(footer.getByRole('link')).toHaveText('Kasutusjuhend')
    await expect(footer.locator('p')).toHaveText(date)
    // The last landmark, after main.
    expect(await page.evaluate(() => document.querySelector('main')!.nextElementSibling?.tagName)).toBe('FOOTER')
    await page.goto('/stop/3605')
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    await expect(page.getByRole('contentinfo').locator('p')).toHaveText(date)
    await expect(page.getByRole('contentinfo').getByRole('link')).toHaveText('Kasutusjuhend')
    await auditAll(page, testInfo, 'stop page with footer')
  })

  test('longest real word: "Autobussikoondis" as a search result and as the stop page heading', async ({ page }, testInfo) => {
    await page.route(SIRI_URL, (route) =>
      route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body: feedBody('838', FORMS) }),
    )
    await page.goto('/')
    await (await openSearch(page)).fill('Autobussikoondis')
    await expect(page.getByRole('status')).toHaveText(/^\d+ peatust? leitud\.$/)
    await auditAll(page, testInfo, 'home, search "Autobussikoondis"')
    await page.goto('/stop/838')
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    await auditAll(page, testInfo, 'stop page "Autobussikoondis"')
  })
})

// ---------------------------------------------------------------- 8. privacy

test.describe('8. privacy across the whole flow', () => {
  test('no coordinate fragments in requests, URLs, storage, history, console or titles', async ({ page, context }) => {
    const A = { latitude: 59.437118, longitude: 24.753531 }
    const B = { latitude: 59.436271, longitude: 24.759263 }
    const fragments = ['59.437', '24.753', '437118', '753531', '59.436', '24.759', '436271', '759263']
    await scriptGeolocation(page, [
      { ...A, accuracy: 20 },
      { ...B, accuracy: 900 },
      { error: 2 },
    ])
    await page.route(SIRI_URL, (route) => {
      const id = new URL(route.request().url()).searchParams.get('stopid') ?? ''
      return route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body: siriBody(id, [{ line: '21', destination: 'Landi', inSeconds: 170 }]) })
    })
    const seen: string[] = []
    const requestUrls: string[] = []
    page.on('request', (r) => requestUrls.push(r.url()))
    page.on('request', (r) => seen.push(`${r.method()} ${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ''}`))
    page.on('console', (m) => seen.push(`console ${m.text()}`))
    page.on('pageerror', (e) => seen.push(`pageerror ${e.message}`))
    await page.goto('/')
    const button = page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })
    await button.click()
    const nearby = page.getByRole('list', { name: 'Lähimad peatused' })
    await expect(nearby.getByRole('link').first()).toBeVisible()
    await page.getByRole('button', { name: 'Uuenda asukohta' }).click()
    await expect(page.getByRole('status')).toHaveText(/Asukoht on ligikaudne/)
    await page.getByRole('button', { name: 'Uuenda asukohta' }).click()
    await expect(page.getByRole('status')).toHaveText(/Asukohta ei õnnestunud uuendada/)
    await (await openSearch(page)).fill('Hobujaama')
    await page.keyboard.press('Enter')
    await nearby.getByRole('link').first().click()
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    seen.push(`title ${await page.title()}`, `url ${page.url()}`)
    await page.getByRole('button', { name: 'Uuenda' }).click()
    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()
    seen.push(`url ${page.url()}`)
    seen.push(
      await page.evaluate(async () =>
        JSON.stringify({
          ls: { ...localStorage },
          ss: { ...sessionStorage },
          cookie: document.cookie,
          history: history.state,
          idb: 'databases' in indexedDB ? await indexedDB.databases() : 'n/a',
          caches: await caches.keys(),
          perf: performance.getEntries().map((e) => e.name),
        }),
      ),
    )
    seen.push(...(await context.cookies()).map((c) => `${c.name}=${c.value}`))
    const blob = seen.join('\n')
    const hits = fragments.filter((f) => blob.includes(f))
    console.log(`privacy: ${seen.length} lines checked (requests, console, storage, history, titles, URLs); fragments found: ${JSON.stringify(hits)}`)
    const siriUrls = requestUrls.filter((s) => s.includes('siri-stop-departures'))
    console.log('live requests:', JSON.stringify([...new Set(siriUrls)]))
    expect(hits).toEqual([])
    for (const u of siriUrls) expect([...new URL(u).searchParams.keys()]).toEqual(['stopid'])
  })
})
