import { cleanup, act, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as siri from '../adapters/siri'
import type { Stop } from '../lib/stops'
import { OFFLINE_ANNOUNCE_AFTER_MS } from '../hooks/useOnline'
import { StopDetailsView } from './StopDetailsView'

const stop: Stop = {
  id: '1013',
  liveId: '1013',
  code: '',
  name: 'Vabaduse väljak',
  lat: 0,
  lon: 0,
  lines: [{ name: '21', mode: 'bus' }],
  moreLines: false,
  directions: ['Kadriorg', 'Tondi'],
  moreDirections: false,
}

/** One bus 21 to Landi, 5 minutes after the response. */
const body = (feed: number) =>
  `Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,${feed},version20201024\nstop,1013\nbus,21,${feed + 300},${feed + 300},Landi,300,Z\n`

function setOnLine(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })
}

/** The browser flag changes and its event fires, as when the radio drops or returns. */
async function goOffline() {
  setOnLine(false)
  await act(async () => {
    window.dispatchEvent(new Event('offline'))
    await vi.advanceTimersByTimeAsync(0)
  })
}
async function goOnline() {
  setOnLine(true)
  await act(async () => {
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
  })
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

/** The open announcement for the default body (decision D2). */
const OPEN = 'Buss 21 suunas Landi, väljub 5 minuti pärast.'
const REFRESHED = 'Buss 21 suunas Landi, väljub 5 minuti pärast. Uuendatud.'
const LOST = 'Reaalajas andmed pole enam saadaval.'
const RESTORED = 'Reaalajas andmed on taas saadaval.'
const UNAVAILABLE = 'Reaalajas väljumised pole praegu saadaval. Proovin automaatselt uuesti.'

const status = () => screen.getByRole('status')
const statusLine = () => document.querySelector('.update-status')?.textContent ?? ''
const sentences = () => [...document.querySelectorAll('.row-sentence')].map((e) => e.textContent)

describe('StopDetailsView', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>
  /** Every text the status region showed, in order. */
  let announced: string[]
  let observer: MutationObserver

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-01T15:00:00Z') })
    setVisibility('visible')
    // No spread on the polling waits (src/lib/polling.ts), so the times below are exact.
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    fetchSpy = vi.spyOn(siri, 'fetchDepartures')
    fetchSpy.mockImplementation(async (stopId: string) => siri.parseSiriResponse(body(61_200), stopId))
    announced = []
    observer = new MutationObserver(() => {
      const text = document.querySelector('[role="status"]')?.textContent ?? ''
      if (text && announced[announced.length - 1] !== text) announced.push(text)
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  afterEach(() => {
    cleanup()
    setOnLine(true)
    observer.disconnect()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function renderView() {
    return render(<StopDetailsView stop={stop} onBack={vi.fn()} headingRef={createRef()} />)
  }

  /**
   * Renders, lets the first load land and its open announcement show. With
   * fake timers React renders at the end of each act, so an announcement set
   * and cleared within one long advance would never reach the DOM.
   */
  async function openView() {
    renderView()
    await advance(0)
    await advance(200)
  }

  it('puts identity and status in one paragraph and names the list without a heading', async () => {
    renderView()
    await advance(0)
    expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu.')
    expect(document.title).toBe('Vabaduse väljak, suunas Kadriorg, Tondi – Tallinna väljumised')
    expect(screen.getByRole('list', { name: 'Väljumised' })).toHaveAttribute('role', 'list')
    expect(screen.queryAllByRole('heading')).toHaveLength(1)
    expect(sentences()).toEqual(['Buss 21 suunas Landi, 5 minuti pärast, hilisemat väljumist pole teada.'])
  })

  it('asks the live feed by the live id when it differs from the stop id (Lennujaam)', async () => {
    const lennujaam: Stop = { ...stop, id: '138215', liveId: '708', name: 'Lennujaam', directions: ['Kopli', 'Tondi'] }
    fetchSpy.mockImplementation(async (liveId: string) =>
      siri.parseSiriResponse(
        `Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,21825,version20201024\nstop,${liveId}\ntram,T2,22030,22020,Kopli,205,\n`,
        liveId,
      ),
    )
    render(<StopDetailsView stop={lennujaam} onBack={vi.fn()} headingRef={createRef()} />)
    await advance(0)
    expect(fetchSpy).toHaveBeenCalled()
    expect(fetchSpy.mock.calls.map((call: unknown[]) => call[0])).toEqual(fetchSpy.mock.calls.map(() => '708'))
    expect(sentences()).toEqual(['Tramm T2 suunas Kopli, 4 minuti pärast, hilisemat väljumist pole teada.'])
  })

  it('announces the first departure after Refresh', async () => {
    await openView()
    fireEvent.click(screen.getByRole('button', { name: 'Uuenda' }))
    await advance(200)
    expect(status()).toHaveTextContent(REFRESHED)
    expect(announced).toEqual([OPEN, REFRESHED])
  })

  it('stops counting once stale, says so in every row, and announces the loss once', async () => {
    await openView()
    fetchSpy.mockRejectedValue(new Error('down'))
    await advance(51_000)
    await advance(200)
    expect(announced).toEqual([OPEN, LOST])
    expect(statusLine()).toMatch(/^Suunas Kadriorg, Tondi\. Andmed on aegunud\. Uuendatud kell 17:00\.$/)
    // 17:00 plus 300 s is 17:05; the row gives that clock time and never minutes.
    expect(sentences()).toEqual(['Aegunud. Buss 21 suunas Landi, plaani järgi kell 17:05, hilisemat väljumist pole teada.'])
    expect(document.querySelector('.departure-times')?.textContent).toBe(
      'Aegunud. Plaani järgi kell 17:05, hilisemat väljumist pole teada',
    )
    await advance(60_000)
    expect(sentences()[0]).toContain('kell 17:05')
    // Once the last known departure is more than 30 s gone, the list gives way to a paragraph.
    await advance(4 * 60_000)
    expect(screen.queryByRole('list', { name: 'Väljumised' })).toBeNull()
    expect(screen.getByText('Viimati teada olnud väljumised on juba möödas.')).toBeInTheDocument()
    expect(announced).toEqual([OPEN, LOST])
  })

  it('shows the stale form at once and silently while resuming, then the live form (decision B5)', async () => {
    await openView()
    setVisibility('hidden')
    await advance(2 * 60_000)
    let release: (() => void) | undefined
    fetchSpy.mockImplementationOnce(
      (stopId: string) =>
        new Promise((resolve) => {
          release = () => resolve(siri.parseSiriResponse(body(61_320), stopId))
        }),
    )
    setVisibility('visible')
    await advance(0)
    expect(statusLine()).toContain('Andmed on aegunud. Uuendatud kell 17:00.')
    expect(sentences()[0]).toMatch(/^Aegunud\. /)
    await act(async () => {
      release?.()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu.')
    expect(sentences()[0]).toBe('Buss 21 suunas Landi, 5 minuti pärast, hilisemat väljumist pole teada.')
    await advance(1000)
    expect(announced).toEqual([OPEN])
  })

  it('announces a lost connection after resuming only when the refresh and its retry both fail', async () => {
    await openView()
    setVisibility('hidden')
    await advance(2 * 60_000)
    fetchSpy.mockRejectedValue(new Error('down'))
    setVisibility('visible')
    await advance(0)
    expect(announced).toEqual([OPEN])
    await advance(2000)
    // React renders once the timers above have run; the announcer then waits 150 ms.
    await advance(200)
    expect(announced).toEqual([OPEN, LOST])
  })

  it('says Refresh cannot work when its attempt fails while offline, and keeps the last update time in the status', async () => {
    renderView()
    await advance(0)
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
    await goOffline()
    expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Oled võrguühenduseta. Andmed on aegunud. Uuendatud kell 17:00.')
    expect(sentences()[0]).toMatch(/^Aegunud\. /)
    const calls = fetchSpy.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Uuenda' }))
    await advance(200)
    // The press really tried the network before giving the offline sentence.
    expect(fetchSpy.mock.calls.length).toBe(calls + 1)
    expect(status()).toHaveTextContent('Oled võrguühenduseta. Väljumisi ei saa praegu uuendada.')
  })

  it('Refresh fetches even when the offline flag is wrong, and a success brings back the live form (plan item 2.1)', async () => {
    renderView()
    await advance(0)
    await goOffline()
    expect(statusLine()).toContain('Oled võrguühenduseta.')
    // The flag still says offline, but the network works.
    fireEvent.click(screen.getByRole('button', { name: 'Uuenda' }))
    await advance(200)
    expect(status()).toHaveTextContent(REFRESHED)
    expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu.')
    expect(sentences()[0]).toBe('Buss 21 suunas Landi, 5 minuti pärast, hilisemat väljumist pole teada.')
  })

  it('a successful automatic poll ends the stale form while the flag still says offline (plan item 2.1)', async () => {
    await openView()
    await goOffline()
    await advance(OFFLINE_ANNOUNCE_AFTER_MS + 500)
    await advance(200)
    expect(announced).toEqual([OPEN, LOST])
    expect(sentences()[0]).toMatch(/^Aegunud\. /)
    // The next poll (15 s after the first) succeeds over the connection the flag denies.
    await advance(15_000)
    await advance(500)
    expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu.')
    expect(sentences()[0]).not.toMatch(/^Aegunud/)
    expect(announced).toEqual([OPEN, LOST, RESTORED])
    // The late "online" event changes nothing and says nothing.
    await goOnline()
    await advance(500)
    expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu.')
    expect(announced).toHaveLength(3)
  })

  it('reads the offline flag again when the page becomes visible, without waiting for an event (plan item 2.1)', async () => {
    renderView()
    await advance(0)
    // The radio dropped while the phone was locked and no event reached the page.
    setVisibility('hidden')
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
    setOnLine(false)
    await advance(10_000)
    setVisibility('visible')
    await advance(0)
    expect(statusLine()).toContain('Oled võrguühenduseta.')
  })

  it('a brief offline moment changes the screen at once but announces nothing (plan item 2.2)', async () => {
    renderView()
    await advance(0)
    await goOffline()
    expect(statusLine()).toContain('Oled võrguühenduseta.')
    await advance(OFFLINE_ANNOUNCE_AFTER_MS - 2000)
    await goOnline()
    await advance(OFFLINE_ANNOUNCE_AFTER_MS + 20_000)
    expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu.')
    expect(announced).toEqual([OPEN])
  })

  it('going offline is announced once it has lasted about 5 seconds, not before (plan item 2.2)', async () => {
    renderView()
    await advance(0)
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
    await goOffline()
    await advance(OFFLINE_ANNOUNCE_AFTER_MS - 500)
    expect(announced).toEqual([OPEN])
    await advance(1000)
    await advance(200)
    expect(announced).toEqual([OPEN, LOST])
  })

  it('unlocking after the loss was announced says nothing until new data arrives (plan item 2.2)', async () => {
    await openView()
    fetchSpy.mockRejectedValue(new Error('down'))
    await advance(51_000)
    await advance(200)
    expect(announced).toEqual([OPEN, LOST])
    setVisibility('hidden')
    await advance(2 * 60_000)
    let release: (() => void) | undefined
    fetchSpy.mockImplementationOnce(
      (stopId: string) =>
        new Promise((resolve) => {
          release = () => resolve(siri.parseSiriResponse(body(61_500), stopId))
        }),
    )
    setVisibility('visible')
    await advance(3000)
    await advance(200)
    expect(statusLine()).toContain('Andmed on aegunud.')
    expect(announced).toEqual([OPEN, LOST])
    await act(async () => {
      release?.()
      await vi.advanceTimersByTimeAsync(0)
    })
    await advance(500)
    expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu.')
    expect(announced).toEqual([OPEN, LOST, RESTORED])
  })

  it('announces the Refresh outcome, not the automatic state change, when the press joined a running poll', async () => {
    renderView()
    await advance(0)
    // Data goes stale while the feed is down.
    fetchSpy.mockRejectedValue(new Error('down'))
    await advance(51_000)
    await advance(200)
    expect(announced).toContain('Reaalajas andmed pole enam saadaval.')
    // The next automatic poll hangs; Refresh is pressed while it runs; then it succeeds.
    let release: (() => void) | undefined
    fetchSpy.mockImplementationOnce(
      (stopId: string) =>
        new Promise((resolve) => {
          release = () => resolve(siri.parseSiriResponse(body(61_260), stopId))
        }),
    )
    await advance(15_000)
    fireEvent.click(screen.getByRole('button', { name: 'Uuenda' }))
    await act(async () => {
      release?.()
      await vi.advanceTimersByTimeAsync(0)
    })
    await advance(500)
    expect(announced.at(-1)).toBe(REFRESHED)
    expect(announced).not.toContain('Reaalajas andmed on taas saadaval.')
  })

  it('announces the Refresh failure, not the automatic one, when the press joined a failing first load', async () => {
    let fail: (() => void) | undefined
    fetchSpy.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error('down'))
        }),
    )
    renderView()
    await advance(0)
    fireEvent.click(screen.getByRole('button', { name: 'Uuenda' }))
    await act(async () => {
      fail?.()
      await vi.advanceTimersByTimeAsync(0)
    })
    await advance(500)
    expect(announced).toEqual(['Uuendamine ebaõnnestus. Reaalajas väljumised pole praegu saadaval.'])
  })

  it('stays stale after coming back online until a request has succeeded, then says live once', async () => {
    renderView()
    await advance(0)
    fetchSpy.mockRejectedValue(new Error('down'))
    await goOffline()
    await advance(OFFLINE_ANNOUNCE_AFTER_MS + 500)
    await advance(200)
    expect(announced.at(-1)).toBe('Reaalajas andmed pole enam saadaval.')
    // Back online after 20 s: the online event triggers a fetch that still fails.
    await advance(20_000)
    await goOnline()
    await advance(500)
    expect(statusLine()).toMatch(/aegunud/)
    expect(announced).not.toContain('Reaalajas andmed on taas saadaval.')
    // The next poll succeeds: now, and only now, live is announced. After the
    // failures at 15 s and on the online event it comes 30 s after the latter (back-off).
    fetchSpy.mockImplementation(async (stopId: string) => siri.parseSiriResponse(body(61_300), stopId))
    await advance(15_000)
    await advance(500)
    expect(statusLine()).toMatch(/aegunud/)
    expect(announced).not.toContain('Reaalajas andmed on taas saadaval.')
    await advance(15_000)
    await advance(500)
    expect(announced.at(-1)).toBe('Reaalajas andmed on taas saadaval.')
    expect(statusLine()).toMatch(/Reaalajas\./)
  })
  describe('the open announcement (decision D2)', () => {
    /** A body with one bus 21 to Landi in `inSeconds`; `predicted` false leaves the expected time out (schedule only). */
    const bodyWith = (inSeconds: number, predicted = true) => (stopId: string) =>
      siri.parseSiriResponse(
        `Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,61200,version20201024\nstop,${stopId}\n` +
          `bus,21,${predicted ? 61_200 + inSeconds : ''},${61_200 + inSeconds},Landi,${inSeconds},Z\n`,
        stopId,
      )

    it('says the first departure once when the first load succeeds, and nothing on later polls', async () => {
      renderView()
      await advance(0)
      await advance(200)
      expect(status()).toHaveTextContent(OPEN)
      await advance(44_000)
      expect(announced).toEqual([OPEN])
    })

    it('uses the row forms: now, a clock time an hour or more away, and schedule only', async () => {
      for (const [inSeconds, predicted, sentence] of [
        [40, true, 'Buss 21 suunas Landi, väljub kohe.'],
        // 17:00 plus 4000 seconds is 18:06.
        [4000, true, 'Buss 21 suunas Landi, väljub kell 18:06.'],
        [180, false, 'Buss 21 suunas Landi, väljub graafiku järgi 3 minuti pärast.'],
      ] as const) {
        announced.length = 0
        fetchSpy.mockImplementation(async (stopId: string) => bodyWith(inSeconds, predicted)(stopId))
        renderView()
        await advance(0)
        await advance(200)
        expect(announced).toEqual([sentence])
        cleanup()
      }
    })

    it('says there are no departures when the feed has none', async () => {
      fetchSpy.mockImplementation(async (stopId: string) =>
        siri.parseSiriResponse('Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,61200,version20201024\n', stopId),
      )
      renderView()
      await advance(0)
      await advance(200)
      expect(announced).toEqual(['Lähiajal väljumisi ei ole.'])
      expect(screen.getByText('Lähiajal väljumisi ei ole.', { selector: '.empty-state' })).toBeInTheDocument()
    })

    it('after a failed first load, the first data gets the open sentence, not "taas saadaval"', async () => {
      fetchSpy.mockRejectedValueOnce(new Error('down'))
      renderView()
      await advance(0)
      await advance(200)
      expect(announced).toEqual([UNAVAILABLE])
      expect(statusLine()).toBe(`Suunas Kadriorg, Tondi. ${UNAVAILABLE}`)
      await advance(15_000)
      await advance(200)
      expect(announced).toEqual([UNAVAILABLE, OPEN])
      // A real loss and recovery afterwards still use the loss and recovery sentences.
      fetchSpy.mockRejectedValue(new Error('down'))
      await advance(50_000)
      await advance(200)
      fetchSpy.mockImplementation(async (stopId: string) => siri.parseSiriResponse(body(61_300), stopId))
      await advance(15_000)
      await advance(200)
      expect(announced).toEqual([UNAVAILABLE, OPEN, LOST, RESTORED])
    })

    it('after an offline first load, the first data gets the open sentence', async () => {
      setOnLine(false)
      fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
      renderView()
      await advance(0)
      expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Oled võrguühenduseta. Väljumised ilmuvad, kui ühendus taastub.')
      fetchSpy.mockImplementation(async (stopId: string) => siri.parseSiriResponse(body(61_200), stopId))
      await goOnline()
      await advance(200)
      expect(announced.at(-1)).toBe(OPEN)
      expect(announced).not.toContain(RESTORED)
    })

    it('a Refresh press that joins the first load gives only the Refresh sentence', async () => {
      let release: (() => void) | undefined
      fetchSpy.mockImplementationOnce(
        (stopId: string) =>
          new Promise((resolve) => {
            release = () => resolve(siri.parseSiriResponse(body(61_200), stopId))
          }),
      )
      renderView()
      await advance(0)
      expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Laen väljumisi.')
      fireEvent.click(screen.getByRole('button', { name: 'Uuenda' }))
      await act(async () => {
        release?.()
        await vi.advanceTimersByTimeAsync(0)
      })
      await advance(500)
      expect(announced).toEqual([REFRESHED])
      await advance(30_000)
      expect(announced).toEqual([REFRESHED])
    })

    it('Refresh with no departures says so before "Uuendatud."', async () => {
      await openView()
      fetchSpy.mockImplementation(async (stopId: string) =>
        siri.parseSiriResponse('Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,61200,version20201024\n', stopId),
      )
      fireEvent.click(screen.getByRole('button', { name: 'Uuenda' }))
      await advance(200)
      expect(announced).toEqual([OPEN, 'Lähiajal väljumisi ei ole. Uuendatud.'])
    })
  })

  it('reports one failed poll after the state word', async () => {
    await openView()
    fetchSpy.mockRejectedValueOnce(new Error('down'))
    await advance(15_000)
    expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu. Viimane katse ebaõnnestus.')
    expect(announced).toEqual([OPEN])
  })

  it('has one spoken status region, last and visually hidden; a visible copy after Refresh is hidden from assistive technology', async () => {
    const { container } = renderView()
    await advance(0)
    await advance(200)
    const refresh = screen.getByRole('button', { name: 'Uuenda' })
    const list = screen.getByRole('list', { name: 'Väljumised' })
    // Exactly one region, and it is the last element of the view, after the list.
    expect(container.querySelectorAll('[role="status"], [aria-live]')).toHaveLength(1)
    const region = status()
    expect(container.lastElementChild).toBe(region)
    expect(region).toHaveClass('visually-hidden')
    expect(list.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The visible copy sits directly after Refresh's bar and says the same, hidden from assistive technology.
    const echo = refresh.parentElement?.nextElementSibling as HTMLElement
    expect(echo).toHaveClass('status-echo')
    expect(echo).toHaveAttribute('aria-hidden', 'true')
    expect(echo.textContent).toBe(OPEN)
    expect(region.textContent).toBe(OPEN)
    // So in the accessibility tree the next thing after Refresh is the list.
    expect(echo.nextElementSibling).toBe(list)
    // Both clear together after 10 seconds.
    await advance(10_000)
    expect(echo.textContent).toBe('')
    expect(region.textContent).toBe('')
  })

  it('the visible copy keeps the tallest height it has had (the list never moves back up)', async () => {
    const heights: Record<string, number> = { '': 0, [OPEN]: 72, [REFRESHED]: 48 }
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const h = this.classList.contains('status-echo') ? (heights[this.textContent ?? ''] ?? 24) : 0
        return { height: h, width: 0, top: 0, left: 0, right: 0, bottom: h, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
      })
    await openView()
    const echo = document.querySelector<HTMLElement>('.status-echo')!
    expect(echo.style.getPropertyValue('--status-echo-floor')).toBe('72px')
    await advance(10_000)
    fireEvent.click(screen.getByRole('button', { name: 'Uuenda' }))
    await advance(200)
    await advance(200)
    expect(echo.textContent).toBe(REFRESHED)
    // A shorter message, then none: the floor stays at the tallest.
    expect(echo.style.getPropertyValue('--status-echo-floor')).toBe('72px')
    await advance(10_000)
    expect(echo.style.getPropertyValue('--status-echo-floor')).toBe('72px')
    rect.mockRestore()
  })

  it('adds the lines to the identity line when told another platform shares name and directions (decision D8)', async () => {
    const twin: Stop = {
      ...stop,
      lines: [
        { name: '41', mode: 'bus' },
        { name: '21', mode: 'bus' },
      ],
      directions: ['Viru keskus', 'Balti jaam'],
    }
    render(<StopDetailsView stop={twin} showLines onBack={vi.fn()} headingRef={createRef()} />)
    await advance(0)
    expect(statusLine()).toBe('Suunas Viru keskus, Balti jaam. Bussid 21, 41. Reaalajas. Uuendatud just praegu.')
  })

  it('ends cut directions with "ja teised" in the identity line (decision D8)', async () => {
    const cut: Stop = { ...stop, directions: ['Väike-Õismäe', 'Pelguranna', 'Landi'], moreDirections: true }
    render(<StopDetailsView stop={cut} onBack={vi.fn()} headingRef={createRef()} />)
    await advance(0)
    expect(statusLine()).toBe('Suunas Väike-Õismäe, Pelguranna, Landi ja teised. Reaalajas. Uuendatud just praegu.')
    expect(document.title).toBe('Vabaduse väljak, suunas Väike-Õismäe, Pelguranna – Tallinna väljumised')
  })

  describe('gentler polling: stale threshold and idle pause', () => {
    const PAUSED = 'Uuendamine on peatatud. Jätkamiseks vajuta Uuenda.'
    /** Bus 21 to Landi at each of `inSeconds` after the response (feed time 17:00). */
    const bodyAt =
      (...inSeconds: number[]) =>
      (stopId: string) =>
        siri.parseSiriResponse(
          `Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,61200,version20201024\nstop,${stopId}\n` +
            inSeconds.map((s) => `bus,21,${61_200 + s},${61_200 + s},Landi,${s},Z`).join('\n') +
            '\n',
          stopId,
        )

    for (const [rate, inSeconds, staleAt] of [
      ['30', 1200, 90],
      ['60', 2400, 180],
    ] as const) {
      it(`at the ${rate} second rate the data turns stale after ${staleAt} seconds, not 45`, async () => {
        fetchSpy.mockImplementation(async (stopId: string) => bodyAt(inSeconds)(stopId))
        await openView()
        fetchSpy.mockRejectedValue(new Error('down'))
        await advance(60_000)
        expect(statusLine()).toMatch(/Reaalajas\. Uuendatud 1 minut tagasi\. Viimane katse ebaõnnestus\.$/)
        // The view's clock ticks every 5 s; the stale form follows on the first tick past the threshold.
        await advance((staleAt - 60) * 1000 - 5000)
        expect(statusLine()).toMatch(/Reaalajas\./)
        expect(sentences()[0]).not.toMatch(/^Aegunud/)
        expect(announced).toEqual([expect.stringMatching(/väljub/)])
        await advance(10_000)
        expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Andmed on aegunud. Uuendatud kell 17:00.')
        expect(sentences()[0]).toMatch(/^Aegunud\. /)
        await advance(200)
        expect(announced.at(-1)).toBe(LOST)
      })
    }

    /** The last poll before the pause, 885 s after opening, at 17:14:45. */
    const LAST_GOOD = 'Uuendatud kell 17:14.'

    /** Opens, pauses at 15 minutes, then waits 5 more so the data is stale too. */
    async function openAndIdle() {
      // The first departure 5 minutes away keeps the 15 s rate; the second is still ahead after the pause.
      fetchSpy.mockImplementation(async (stopId: string) => bodyAt(300, 1500)(stopId))
      await openView()
      await advance(15 * 60_000)
      await advance(200)
      expect(announced).toEqual([OPEN, PAUSED])
      await advance(5 * 60_000)
    }

    it('announces the pause once and the status line says how to continue', async () => {
      await openAndIdle()
      expect(announced).toEqual([OPEN, PAUSED])
      // The status line keeps the last update time (17:14:45); the announcement stays short.
      expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Uuendamine on peatatud. Uuendatud kell 17:14. Jätkamiseks vajuta Uuenda.')
      expect(document.querySelector('.update-status')).toHaveAttribute('data-state', 'paused')
      // The rows have their stale form; the data going stale was not announced as a loss.
      expect(sentences()).toEqual([expect.stringMatching(/^Aegunud\. Buss 21 suunas Landi, plaani järgi kell 17:\d\d, /)])
      const calls = fetchSpy.mock.calls.length
      await advance(20 * 60_000)
      expect(fetchSpy.mock.calls.length).toBe(calls)
      expect(announced).toEqual([OPEN, PAUSED])
      expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Uuendamine on peatatud. Uuendatud kell 17:14. Jätkamiseks vajuta Uuenda.')
      // The button is there, enabled, named as the sentence says.
      expect(screen.getByRole('button', { name: 'Uuenda' })).toBeEnabled()
    })

    it('Uuenda alone resumes (a VoiceOver double tap gives no document event): one Refresh sentence, then polling again', async () => {
      await openAndIdle()
      const calls = fetchSpy.mock.calls.length
      fetchSpy.mockImplementation(async (stopId: string) => bodyAt(300, 1500)(stopId))
      // fireEvent.click dispatches only the click, as a screen reader's activation does.
      fireEvent.click(screen.getByRole('button', { name: 'Uuenda' }))
      await advance(200)
      expect(fetchSpy.mock.calls.length).toBe(calls + 1)
      expect(announced).toEqual([OPEN, PAUSED, REFRESHED])
      expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu.')
      await advance(15_000)
      expect(fetchSpy.mock.calls.length).toBe(calls + 2)
      expect(announced).toEqual([OPEN, PAUSED, REFRESHED])
    })

    it('Uuenda during the pause that fails gives the Refresh failure sentence only', async () => {
      await openAndIdle()
      fetchSpy.mockRejectedValue(new Error('down'))
      fireEvent.click(screen.getByRole('button', { name: 'Uuenda' }))
      await advance(200)
      await advance(200)
      expect(announced).toEqual([OPEN, PAUSED, 'Uuendamine ebaõnnestus. Näitan viimati saadud andmeid.'])
      expect(statusLine()).toBe(`Suunas Kadriorg, Tondi. Andmed on aegunud. ${LAST_GOOD}`)
    })

    it('resuming by interaction fetches at once and announces nothing when it works', async () => {
      await openAndIdle()
      const calls = fetchSpy.mock.calls.length
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(fetchSpy.mock.calls.length).toBe(calls + 1)
      expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu.')
      await advance(5000)
      expect(announced).toEqual([OPEN, PAUSED])
    })

    it('resuming by interaction announces the loss once when the fetch and its retry both fail', async () => {
      await openAndIdle()
      fetchSpy.mockRejectedValue(new Error('down'))
      await act(async () => {
        document.dispatchEvent(new Event('touchstart'))
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(announced).toEqual([OPEN, PAUSED])
      await advance(2000)
      await advance(200)
      expect(announced).toEqual([OPEN, PAUSED, LOST])
      expect(statusLine()).toBe(`Suunas Kadriorg, Tondi. Andmed on aegunud. ${LAST_GOOD}`)
    })

    it('resuming by returning to the page announces nothing when it works', async () => {
      await openAndIdle()
      setVisibility('hidden')
      await advance(60_000)
      setVisibility('visible')
      await advance(0)
      await advance(3000)
      expect(statusLine()).toBe('Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu.')
      expect(announced).toEqual([OPEN, PAUSED])
    })
  })
})

