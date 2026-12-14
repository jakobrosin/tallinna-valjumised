import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as siri from '../adapters/siri'
import { usePressRecord } from '../hooks/usePressRecord'
import type { Place } from '../lib/places'
import type { Stop } from '../lib/stops'
import { PlaceView, UnknownPlaceView } from './PlaceView'

/** A test place with three stops north of its point, at about 50, 120 and 200 metres, and one where nobody boards. */
const place: Place = { slug: 'lennujaam', city: 'tallinn', point: { lat: 59.4, lon: 24.7 }, radiusMetres: 300 }
const north = (metres: number) => 59.4 + metres / 111_195
function stop(id: string, liveId: string, metres: number, extra: Partial<Stop> = {}): Stop {
  return {
    id,
    liveId,
    code: '',
    name: 'Lennujaam',
    lat: north(metres),
    lon: 24.7,
    lines: [{ name: '2', mode: 'bus' }],
    moreLines: false,
    directions: [`Suund ${id}`],
    moreDirections: false,
    ...extra,
  }
}
const STOPS: Stop[] = [
  stop('a', '11', 50),
  stop('b', '12', 120, { lines: [{ name: 'T4', mode: 'tram' }], directions: ['Tondi'] }),
  stop('c', '13', 200),
  stop('alight', '14', 30, { lines: [] }),
  stop('far', '15', 900),
]

/** A place answer: sections in the order given, each departure `seconds` away. */
function answer(sections: [string, number[]][], asked: readonly string[]) {
  const feed = 61_200
  const lines = [`Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,${feed},version20201024`]
  for (const [id, secs] of sections) {
    lines.push(`stop,${id}`)
    for (const s of secs) lines.push(`bus,2,${feed + s},${feed + s},Balti jaam,${s},Z`)
  }
  return siri.parseSiriSections(lines.join('\n'), asked)
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

const statusLine = () => document.querySelector('.update-status')?.textContent ?? ''

describe('PlaceView', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>
  let announced: string[]
  let observer: MutationObserver

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-14T15:00:00Z') })
    setVisibility('visible')
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    fetchSpy = vi.spyOn(siri, 'fetchDeparturesForStops')
    fetchSpy.mockImplementation(async (ids: readonly string[]) =>
      answer(
        ids.map((id) => [id, id === '12' ? [] : [300, 1200]]),
        ids,
      ),
    )
    announced = []
    observer = new MutationObserver(() => {
      const text = document.querySelector('[role="status"]')?.textContent ?? ''
      if (text && announced[announced.length - 1] !== text) announced.push(text)
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  afterEach(() => {
    cleanup()
    observer.disconnect()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function renderPlace(props: Partial<Parameters<typeof PlaceView>[0]> = {}) {
    const press = renderHook(() => usePressRecord()).result.current
    const onSelectStop = vi.fn()
    const view = render(
      <main>
        <PlaceView
          place={place}
          stops={STOPS}
          stopsError={false}
          onRetryStops={async () => true}
          retryPress={press}
          onBack={() => {}}
          onSelectStop={onSelectStop}
          headingRef={createRef()}
          {...props}
        />
      </main>,
    )
    return { ...view, onSelectStop }
  }

  it('shows the place, the identity line and one heading link per boarding stop, nearest first', async () => {
    renderPlace()
    expect(document.title).toBe('Lennujaam – Tallinna väljumised')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Lennujaam')
    expect(statusLine()).toBe('3 peatust, kaugused lennujaamast, mitte sinu asukohast. Laen väljumisi.')
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings).toEqual([
      'Lennujaam, suunas Suund a, 50 meetrit, buss 2',
      'Lennujaam, suunas Tondi, 120 meetrit, tramm T4',
      'Lennujaam, suunas Suund c, 200 meetrit, buss 2',
    ])
    expect(screen.getByRole('link', { name: /suunas Tondi/ }).getAttribute('href')).toBe('/stop/b')
    await advance(0)
  })

  it('asks for all stops in one request, by live id, and announces once when the departures arrive', async () => {
    renderPlace()
    await advance(0)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0][0]).toEqual(['11', '12', '13'])
    expect(statusLine()).toBe('3 peatust, kaugused lennujaamast, mitte sinu asukohast. Reaalajas. Uuendatud just praegu.')
    // Each stop's list follows its heading and has no name of its own: the heading says which stop it is.
    const heading = screen.getByRole('heading', { level: 2, name: 'Lennujaam, suunas Suund a, 50 meetrit, buss 2' })
    const list = heading.nextElementSibling as HTMLElement
    expect(list.getAttribute('role')).toBe('list')
    expect(list.hasAttribute('aria-label')).toBe(false)
    expect(list.hasAttribute('aria-labelledby')).toBe(false)
    expect(document.querySelectorAll('.departure-list[aria-label], .departure-list[aria-labelledby]')).toHaveLength(0)
    expect(list.querySelector('.row-sentence')?.textContent).toBe(
      'Buss 2 suunas Balti jaam, 5 minuti pärast, seejärel 20 minuti pärast.',
    )
    expect(screen.getByText('Lähiajal väljumisi ei ole.')).toBeTruthy()
    await advance(200)
    expect(announced).toEqual(['Väljumised laaditud, 3 peatust.'])
    // Later polls say nothing.
    await advance(120_000)
    expect(announced).toEqual(['Väljumised laaditud, 3 peatust.'])
  })

  it('polls every 30 seconds while a departure is near', async () => {
    renderPlace()
    await advance(0)
    await advance(29_000)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    await advance(1000)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    await advance(30_000)
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it('goes stale after 90 seconds without a good answer and says so once', async () => {
    renderPlace()
    await advance(0)
    await advance(200)
    fetchSpy.mockRejectedValue(new siri.SiriParseError('Received HTML instead of departures', 'html'))
    await advance(89_000)
    expect(statusLine()).toMatch(/Reaalajas\. Uuendatud 1 minut tagasi\. Viimane katse ebaõnnestus\.$/)
    await advance(6000)
    expect(statusLine()).toMatch(/Andmed on aegunud\. Uuendatud kell \d{1,2}:\d\d\.$/)
    await advance(200)
    expect(announced).toEqual(['Väljumised laaditud, 3 peatust.', 'Reaalajas andmed pole enam saadaval.'])
    expect(document.querySelector('.row-sentence')?.textContent).toMatch(/^Aegunud\./)
  })

  it('Uuenda announces the count with "uuendatud", or that nothing is due', async () => {
    renderPlace()
    await advance(200)
    const refresh = screen.getByRole('button', { name: 'Uuenda' })
    await act(async () => {
      fireEvent.click(refresh)
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(announced.at(-1)).toBe('Väljumised uuendatud, 3 peatust.')
    fetchSpy.mockImplementation(async (ids: readonly string[]) => answer(ids.map((id) => [id, []]), ids))
    await act(async () => {
      fireEvent.click(refresh)
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(announced.at(-1)).toBe('Lähiajal väljumisi ei ole. Uuendatud.')
  })

  it('says nothing is due for a stop the answer left out, as for any quiet stop', async () => {
    fetchSpy.mockImplementation(async (ids: readonly string[]) => answer([['11', [300]]], ids))
    renderPlace()
    await advance(0)
    await advance(200)
    const empty = () => [...document.querySelectorAll('.place-stop .empty-state')].map((p) => p.textContent)
    expect(empty()).toEqual(['Lähiajal väljumisi ei ole.', 'Lähiajal väljumisi ei ole.'])
    expect(announced).toEqual(['Väljumised laaditud, 3 peatust.'])
  })

  it('reads the header line alone as nothing due anywhere: says so once and polls at the slow rate', async () => {
    fetchSpy.mockImplementation(async (ids: readonly string[]) => answer([], ids))
    renderPlace()
    await advance(0)
    await advance(200)
    expect([...document.querySelectorAll('.place-stop .empty-state')].map((p) => p.textContent)).toEqual([
      'Lähiajal väljumisi ei ole.',
      'Lähiajal väljumisi ei ole.',
      'Lähiajal väljumisi ei ole.',
    ])
    expect(document.querySelectorAll('.departure-list')).toHaveLength(0)
    expect(statusLine()).toBe('3 peatust, kaugused lennujaamast, mitte sinu asukohast. Reaalajas. Uuendatud just praegu.')
    expect(announced).toEqual(['Lähiajal väljumisi ei ole.'])
    // Nothing due anywhere: the next request comes after 60 seconds, not 30.
    await advance(58_000)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    await advance(2000)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(announced).toEqual(['Lähiajal väljumisi ei ole.'])
  })

  it('opens a stop through onSelectStop on a plain click, and leaves modified clicks to the browser', async () => {
    const { onSelectStop } = renderPlace()
    await advance(0)
    const link = screen.getByRole('link', { name: /suunas Tondi/ })
    fireEvent.click(link)
    expect(onSelectStop).toHaveBeenCalledWith(STOPS[1])
    fireEvent.click(link, { metaKey: true })
    expect(onSelectStop).toHaveBeenCalledTimes(1)
  })

  it('while the stop list loads, shows the heading and the loading text, and asks nothing', async () => {
    renderPlace({ stops: null })
    await advance(0)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Lennujaam')
    expect(statusLine()).toBe('Laen väljumisi.')
    expect(screen.queryAllByRole('heading', { level: 2 })).toEqual([])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('when the stop list failed, offers "Proovi uuesti" and announces a second failure', async () => {
    const onRetryStops = vi.fn(async () => false)
    renderPlace({ stops: null, stopsError: true, onRetryStops })
    expect(screen.getByText('Peatuste nimekirja ei õnnestunud laadida.')).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Proovi uuesti' }))
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(onRetryStops).toHaveBeenCalledTimes(1)
    expect(announced).toEqual(['Peatuste nimekirja ei õnnestunud laadida.'])
  })

  it('with no boarding stop within the radius, says so and asks nothing', async () => {
    renderPlace({ stops: [STOPS[3], STOPS[4]] })
    await advance(0)
    expect(screen.getByText('Selle koha lähedal peatusi ei leitud.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Uuenda' })).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('speaks "1 peatus" and "kaugus" with a single stop', async () => {
    renderPlace({ stops: [STOPS[0]] })
    expect(statusLine()).toBe('1 peatus, kaugus lennujaamast, mitte sinu asukohast. Laen väljumisi.')
    await advance(0)
    await advance(200)
    expect(announced).toEqual(['Väljumised laaditud, 1 peatus.'])
  })
})

describe('UnknownPlaceView', () => {
  afterEach(() => cleanup())

  it('names the problem in the heading and lists every place as a link, in a list without a name of its own', () => {
    const onSelectPlace = vi.fn()
    render(<UnknownPlaceView onBack={() => {}} onSelectPlace={onSelectPlace} headingRef={createRef()} />)
    expect(document.title).toBe('Kohta ei leitud – Tallinna väljumised')
    const list = screen.getByRole('list')
    expect(list.hasAttribute('aria-labelledby')).toBe(false)
    expect(list.hasAttribute('aria-label')).toBe(false)
    const links = [...list.querySelectorAll('a')]
    expect(links).toHaveLength(8)
    expect(links[0].getAttribute('href')).toBe('/place/bussijaam')
    fireEvent.click(links[3])
    expect(onSelectPlace).toHaveBeenCalledWith(expect.objectContaining({ slug: 'lennujaam' }))
    expect(screen.queryByRole('status')).toBeNull()
  })
})
