import { expect, test } from '@playwright/test'
import { SIRI_URL, siriBody } from './helpers.ts'

/**
 * The live feed is keyed by the provider's id (GTFS thoreb_id), not by the
 * GTFS stop_id. Lennujaam's stop_id is 138215 and its live id is 708: the
 * address keeps the stop_id, the request must carry the live id.
 */
test('Lennujaam at /stop/138215 asks the live feed for stopid=708 and shows its departures', async ({ page }) => {
  const requested: string[] = []
  await page.route(SIRI_URL, (route) => {
    const id = new URL(route.request().url()).searchParams.get('stopid') ?? ''
    requested.push(id)
    // The real feed answers an id it does not know with the header alone.
    const departures = id === '708' ? [{ mode: 'tram', line: 'T2', destination: 'Kopli', inSeconds: 205 }] : []
    return route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body: siriBody(id, departures) })
  })
  await page.goto('/stop/138215')
  await expect(page.getByRole('heading', { level: 1, name: 'Lennujaam' })).toBeVisible()
  const list = page.getByRole('list', { name: 'Väljumised' })
  await expect(list.getByText('Tramm T2 suunas Kopli, 4 minuti pärast')).toBeVisible()
  await expect(page).toHaveURL(/\/stop\/138215$/)
  expect(requested.length).toBeGreaterThan(0)
  expect([...new Set(requested)]).toEqual(['708'])
})
