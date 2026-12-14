import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  CENTRAL_TALLINN,
  MIXED_DEPARTURES,
  SIRI_URL,
  SEARCH_RESULTS,
  mockSiri,
  openSearch,
  primaryPointer,
  requestedLiveIds,
  scriptGeolocation,
  siriBody,
  siriPlaceBody,
} from './helpers.ts'

/**
 * The accessibility-tree guard of the visual design. What a screen reader meets must not change when only the look
 * changes, so main and the footer are written out as ARIA snapshots in
 * every primary state and compared, as text, with the baselines in
 * e2e/__snapshots__/a11y-tree.spec.ts/. The baselines were recorded from
 * the code before the pass (commit db253e9) and any difference fails.
 *
 * Text, not pixels: the baselines are recorded on a Mac and compared on
 * Linux in CI, and an accessibility tree is the same on both.
 *
 * What is held still so a snapshot depends only on the code:
 * - the stop list is a frozen copy (e2e/fixtures/stops-tree.json, the stops
 *   within 2 km of Vabaduse väljak plus every "Vabaduse" stop), so a
 *   `npm run stops:update` does not change the baselines;
 * - clock times become "H:MM" and the build date "D. kuu AAAA";
 * - the changelog's releases are cut after its heading, because every pull
 *   request adds a line there; e2e/manual.spec.ts checks them against the
 *   file instead.
 *
 * The place page baselines and the first screen with the places list open
 * were recorded when they were added (14 December 2026).
 *
 * A deliberate change to labels, structure or the manual's text is
 * recorded with `npx playwright test e2e/a11y-tree.spec.ts --update-snapshots`
 * and the diff of the -aria.yml files is reviewed like code (Playwright
 * writes the name "x.aria.yml" as "x-aria.yml").
 */

const STOPS_FIXTURE = readFileSync(new URL('./fixtures/stops-tree.json', import.meta.url), 'utf8')
const HERE = { ...CENTRAL_TALLINN, accuracy: 20 }
/** Hobujaama: a central stop with directions, so the identity line is in every stop state. */
const STOP = '/stop/3605'
/** The D-terminal: three stops, all in the frozen stop list. */
const PLACE = '/place/d-terminal'

async function frozenStops(page: Page) {
  await page.route('**/stops.json', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: STOPS_FIXTURE }),
  )
}

function normalise(snapshot: string): string {
  return snapshot
    .replace(/\b([01]?\d|2[0-3]):[0-5]\d\b/g, 'H:MM')
    .replace(/Versioon \d{1,2}\. [a-zõäöü]+ \d{4}/g, 'Versioon D. kuu AAAA')
}

/** Drops the changelog's releases: everything after its heading up to the end of main. */
function withoutReleases(main: string): string {
  const lines = main.split('\n')
  const at = lines.findIndex((l) => l.includes('heading "Muudatuste logi" [level=2]'))
  return at === -1 ? main : lines.slice(0, at + 1).join('\n')
}

async function tree(page: Page, options: { cutReleases?: boolean } = {}): Promise<string> {
  const main = await page.locator('main').ariaSnapshot()
  const footer = await page.locator('footer').ariaSnapshot()
  return normalise(`${options.cutReleases ? withoutReleases(main) : main}\n${footer}\n`)
}

async function advance(page: Page, ms: number, step = 1000) {
  for (let done = 0; done < ms; done += step) {
    await page.clock.runFor(Math.min(step, ms - done))
    await page.waitForTimeout(10)
  }
}

test.beforeEach(async ({ page }) => {
  await frozenStops(page)
})

test.describe('first screen', () => {
  test('before location', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })).toBeVisible()
    expect(await tree(page)).toMatchSnapshot('home-before-location.aria.yml')
  })

  test('located, with the nearby list', async ({ page }) => {
    await scriptGeolocation(page, [HERE])
    await page.goto('/')
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
    await expect(page.getByRole('list', { name: 'Lähimad peatused' })).toBeVisible()
    await expect(page.getByRole('status')).toHaveText(/leitud\.$/)
    expect(await tree(page)).toMatchSnapshot('home-located.aria.yml')
  })

  test('search open with results', async ({ page }) => {
    await page.goto('/')
    const field = await openSearch(page)
    await field.fill('vabaduse')
    await expect(page.getByRole('list', SEARCH_RESULTS)).toBeVisible()
    await expect(page.getByRole('status')).toHaveText(/leitud\.$/)
    expect(await tree(page)).toMatchSnapshot('home-search-results.aria.yml')
  })

  test('location denied', async ({ page }) => {
    await scriptGeolocation(page, [{ error: 1 }])
    await page.goto('/')
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
    await expect(page.getByRole('status')).toHaveText(/^Asukoha kasutamine on keelatud\./)
    expect(await tree(page)).toMatchSnapshot('home-location-denied.aria.yml')
  })

  test('places list open', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Olulised kohad' }).click()
    await expect(page.getByRole('list', { name: 'Olulised kohad' })).toBeVisible()
    expect(await tree(page)).toMatchSnapshot('home-places-open.aria.yml')
  })

  test('stop list failed', async ({ page }) => {
    await page.unroute('**/stops.json')
    await page.route('**/stops.json', (route) => route.fulfill({ status: 503, body: 'down' }))
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Proovi uuesti' })).toBeVisible()
    expect(await tree(page)).toMatchSnapshot('home-stops-failed.aria.yml')
  })
})

test.describe('stop page', () => {
  test('live, with every row form', async ({ page }) => {
    await mockSiri(page, MIXED_DEPARTURES)
    await page.goto(STOP)
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    await expect(page.getByRole('status')).toHaveText(/väljub/)
    expect(await tree(page)).toMatchSnapshot('stop-live.aria.yml')
  })

  test('stale', async ({ page }) => {
    let fail = false
    await page.route(SIRI_URL, (route) => {
      if (fail) return route.fulfill({ status: 503, body: 'down' })
      return route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body: siriBody('3605', MIXED_DEPARTURES) })
    })
    await page.clock.install()
    await page.goto(STOP)
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    fail = true
    await advance(page, 51_000)
    await expect(page.locator('.update-status')).toHaveText(/Andmed on aegunud\./)
    await advance(page, 500, 100)
    await expect(page.getByRole('status')).toHaveText('Reaalajas andmed pole enam saadaval.')
    expect(await tree(page)).toMatchSnapshot('stop-stale.aria.yml')
  })

  test('paused after 15 idle minutes', async ({ page }) => {
    test.setTimeout(120_000)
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
    await advance(page, 500, 100)
    await expect(page.getByRole('status')).toHaveText('Uuendamine on peatatud. Jätkamiseks vajuta Uuenda.')
    expect(await tree(page)).toMatchSnapshot('stop-paused.aria.yml')
  })

  test('empty', async ({ page }) => {
    await mockSiri(page, [])
    await page.goto(STOP)
    await expect(page.getByText('Lähiajal väljumisi ei ole.', { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('status')).toHaveText('Lähiajal väljumisi ei ole.')
    expect(await tree(page)).toMatchSnapshot('stop-empty.aria.yml')
  })

  test('failed without data', async ({ page }) => {
    await page.route(SIRI_URL, (route) => route.fulfill({ status: 503, body: 'down' }))
    await page.goto(STOP)
    await expect(page.getByRole('status')).toHaveText('Reaalajas väljumised pole praegu saadaval. Proovin automaatselt uuesti.')
    expect(await tree(page)).toMatchSnapshot('stop-failed.aria.yml')
  })
})

test.describe('place page', () => {
  test('loading the departures', async ({ page }) => {
    await page.route(SIRI_URL, () => {
      // Never answered: the page stays in its loading state.
    })
    await page.goto(PLACE)
    await expect(page.locator('.update-status')).toHaveText(/Laen väljumisi\.$/)
    await expect(page.getByRole('heading', { level: 2 })).toHaveCount(3)
    expect(await tree(page)).toMatchSnapshot('place-loading.aria.yml')
  })

  test('live, with a stop that has nothing due', async ({ page }) => {
    await page.route(SIRI_URL, (route) => {
      const [first, second, third] = requestedLiveIds(route.request().url())
      return route.fulfill({
        status: 200,
        contentType: 'text/plain; charset=UTF-8',
        body: siriPlaceBody([
          [first, MIXED_DEPARTURES.slice(0, 4)],
          [second, []],
          [third, MIXED_DEPARTURES.slice(4, 7)],
        ]),
      })
    })
    await page.goto(PLACE)
    await expect(page.locator('.departure-list')).toHaveCount(2)
    await expect(page.getByRole('status')).toHaveText('Väljumised laaditud, 3 peatust.')
    expect(await tree(page)).toMatchSnapshot('place-live.aria.yml')
  })

  test('stale', async ({ page }) => {
    let fail = false
    await page.route(SIRI_URL, (route) => {
      if (fail) return route.fulfill({ status: 503, body: 'down' })
      const ids = requestedLiveIds(route.request().url())
      return route.fulfill({ status: 200, body: siriPlaceBody(ids.map((id) => [id, MIXED_DEPARTURES.slice(0, 4)])) })
    })
    await page.clock.install()
    await page.goto(PLACE)
    await expect(page.locator('.departure-list')).toHaveCount(3)
    fail = true
    await advance(page, 92_000)
    await expect(page.locator('.update-status')).toHaveText(/Andmed on aegunud\./)
    await advance(page, 500, 100)
    await expect(page.getByRole('status')).toHaveText('Reaalajas andmed pole enam saadaval.')
    expect(await tree(page)).toMatchSnapshot('place-stale.aria.yml')
  })

  test('paused after 15 idle minutes', async ({ page }) => {
    test.setTimeout(120_000)
    await primaryPointer(page, 'fine')
    await mockSiri(page, [
      { line: '21', destination: 'Landi', inSeconds: 300 },
      { line: '21', destination: 'Landi', inSeconds: 2400 },
    ])
    await page.clock.install()
    await page.goto(PLACE)
    await expect(page.locator('.departure-list')).toHaveCount(3)
    await advance(page, 15 * 60_000 + 5000, 5000)
    await expect(page.locator('.update-status')).toHaveText(/Uuendamine on peatatud\./)
    await advance(page, 500, 100)
    await expect(page.getByRole('status')).toHaveText('Uuendamine on peatatud. Jätkamiseks vajuta Uuenda.')
    expect(await tree(page)).toMatchSnapshot('place-paused.aria.yml')
  })

  test('failed without data', async ({ page }) => {
    await page.route(SIRI_URL, (route) => route.fulfill({ status: 503, body: 'down' }))
    await page.goto(PLACE)
    await expect(page.getByRole('status')).toHaveText('Reaalajas väljumised pole praegu saadaval. Proovin automaatselt uuesti.')
    expect(await tree(page)).toMatchSnapshot('place-failed.aria.yml')
  })

  test('unknown place', async ({ page }) => {
    await page.goto('/place/tundmatu')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sellist kohta ei leitud. Vali koht loendist.')
    expect(await tree(page)).toMatchSnapshot('place-unknown.aria.yml')
  })
})

test('the manual', async ({ page }) => {
  await page.goto('/juhend')
  await expect(page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })).toBeVisible()
  expect(await tree(page, { cutReleases: true })).toMatchSnapshot('manual.aria.yml')
})
