import { expect, test, type Page } from '@playwright/test'
import { announcements, expectNoSeriousA11yViolations, mockSiri, recordAnnouncements } from './helpers.ts'

/**
 * The stop page's status message (12 December 2026): the one spoken status
 * region is the last element of main and visually hidden; a visible copy
 * hidden from assistive technology sits after "Uuenda", reserves two lines
 * and never shrinks, so the list does not jump down and back up.
 */

const DEPARTURES = [
  { line: '21', destination: 'Landi', inSeconds: 170 },
  { line: '21', destination: 'Landi', inSeconds: 1010 },
  { line: '5', destination: 'Metsakalmistu', inSeconds: 400 },
]
const OPEN = /^Buss 21 suunas Landi, väljub 3 minuti pärast\.$/
const REFRESHED = /^Buss 21 suunas Landi, väljub \d minuti pärast\. Uuendatud\.$/

/** Records the departure list's top edge (page coordinates) after every DOM change, with the status text at that moment. */
async function recordListTops(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __tops: { top: number; status: string }[] }
    w.__tops = []
    new MutationObserver(() => {
      const list = document.querySelector('.departure-list')
      if (!list) return
      const top = list.getBoundingClientRect().top + window.scrollY
      const status = document.querySelector('[role="status"]')?.textContent ?? ''
      const last = w.__tops.at(-1)
      if (!last || last.top !== top || last.status !== status) w.__tops.push({ top, status })
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
  })
}

async function tops(page: Page) {
  return page.evaluate(() => (window as unknown as { __tops: { top: number; status: string }[] }).__tops)
}

async function echoLines(page: Page) {
  return page.locator('.status-echo').evaluate((el) => {
    const lh = parseFloat(getComputedStyle(el).lineHeight)
    return { height: el.getBoundingClientRect().height, lineHeight: lh, text: el.textContent }
  })
}

/** Advances the page's fake clock in steps with short real pauses, so React renders and timers chain. */
async function advance(page: Page, ms: number, step = 500) {
  for (let done = 0; done < ms; done += step) {
    await page.clock.runFor(Math.min(step, ms - done))
    await page.waitForTimeout(10)
  }
}

/** One swipe from "Uuenda" reaches the first departure: in the accessibility tree the list follows the button. */
async function listFollowsRefresh(page: Page) {
  const snapshot = await page.getByRole('main').ariaSnapshot()
  const lines = snapshot.split('\n').map((l) => l.trim())
  const i = lines.findIndex((l) => l.startsWith('- button "Uuenda"'))
  expect(i, snapshot).toBeGreaterThanOrEqual(0)
  expect(lines[i + 1], snapshot).toMatch(/^- list "Väljumised"/)
  return snapshot
}

for (const view of [
  { name: '375 pixels', width: 375, height: 740, fontSize: '' },
  { name: '320 pixels with 200 percent text', width: 320, height: 640, fontSize: '200%' },
]) {
  test(`${view.name}: the list keeps its place while a message comes and goes, and never moves up`, async ({ page }) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: view.width, height: view.height })
    if (view.fontSize) {
      await page.addInitScript((size) => {
        // The html element may not exist yet when init scripts run.
        const apply = () => document.documentElement?.style.setProperty('font-size', size)
        apply()
        document.addEventListener('DOMContentLoaded', apply)
      }, view.fontSize)
    }
    await mockSiri(page, DEPARTURES)
    await recordAnnouncements(page)
    await recordListTops(page)
    await page.clock.install()
    await page.goto('/stop/1013')
    const list = page.getByRole('list', { name: 'Väljumised' })
    await expect(list).toBeVisible()
    const status = page.getByRole('status')
    expect(await page.evaluate(() => [window.innerWidth, getComputedStyle(document.documentElement).fontSize])).toEqual([
      view.width,
      view.fontSize ? '32px' : '16px',
    ])

    // During the open announcement.
    await advance(page, 300, 100)
    await expect(status).toHaveText(OPEN)
    await expect(page.locator('.status-echo')).toHaveText(OPEN)
    const openEcho = await echoLines(page)
    // Exactly one status region; the visible copy is not in the accessibility tree.
    await expect(page.locator('[role="status"], [aria-live]')).toHaveCount(1)
    expect(await page.getByRole('main').evaluate((main) => main.lastElementChild?.getAttribute('role'))).toBe('status')
    await expect(page.locator('.status-echo')).toHaveAttribute('aria-hidden', 'true')
    const during = await listFollowsRefresh(page)
    const openText = (await status.textContent()) ?? ''
    expect(during.split(openText).length - 1, during).toBe(1)

    // After it clears.
    await advance(page, 11_000)
    await expect(status).toHaveText('')
    await listFollowsRefresh(page)

    // "Uuenda": during and after its message.
    const refresh = page.getByRole('button', { name: 'Uuenda' })
    await refresh.click()
    await advance(page, 400, 100)
    await expect(status).toHaveText(REFRESHED)
    const refreshEcho = await echoLines(page)
    await listFollowsRefresh(page)
    await advance(page, 11_000)
    await expect(status).toHaveText('')

    expect(await announcements(page)).toEqual([expect.stringMatching(OPEN), expect.stringMatching(REFRESHED)])

    const seen = await tops(page)
    const positions = seen.map((s) => Math.round(s.top * 10) / 10)
    console.log(
      `${view.name}: list top at each change, with the status text then: ` +
        seen.map((s) => `${Math.round(s.top * 10) / 10} (${s.status ? 'message' : 'no message'})`).join(', ') +
        `. Visible copy: open message ${Math.round(openEcho.height)} px (${Math.round(openEcho.height / openEcho.lineHeight)} lines),` +
        ` refresh message ${Math.round(refreshEcho.height)} px (${Math.round(refreshEcho.height / refreshEcho.lineHeight)} lines).`,
    )
    // Before, during and after both messages.
    expect(seen.some((s) => s.status === '')).toBe(true)
    expect(seen.some((s) => s.status !== '')).toBe(true)
    // Never upward.
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i], `move ${i}: ${positions[i - 1]} to ${positions[i]}`).toBeGreaterThanOrEqual(positions[i - 1] - 0.5)
    }
    const fitsTwoLines = (e: { height: number; lineHeight: number }) => e.height <= 2 * e.lineHeight + 0.5
    if (view.fontSize === '') {
      // The common case at a phone width: both messages fit the two reserved lines.
      expect(fitsTwoLines(openEcho) && fitsTwoLines(refreshEcho), JSON.stringify([openEcho, refreshEcho])).toBe(true)
    }
    if (fitsTwoLines(openEcho) && fitsTwoLines(refreshEcho)) {
      // Then the list never moves at all.
      expect(Math.max(...positions) - Math.min(...positions), positions.join(', ')).toBeLessThanOrEqual(0.5)
    }

    // axe with a message showing and its visible copy, with real timers.
    await page.clock.resume()
    await refresh.click()
    await expect(status).toHaveText(REFRESHED)
    await expectNoSeriousA11yViolations(page)
  })
}
