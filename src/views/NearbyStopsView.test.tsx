import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GeoState } from '../hooks/useGeolocation'
import { SEARCH_ANNOUNCE_DELAY_MS } from '../lib/search'
import type { Stop } from '../lib/stops'
import { NearbyStopsView, type SearchMemory } from './NearbyStopsView'

const stop = (id: string, name: string): Stop => ({
  id,
  liveId: id,
  code: '',
  name,
  lat: 59.43,
  lon: 24.75,
  lines: [],
  moreLines: false,
  directions: [],
  moreDirections: false,
})
const STOPS = [stop('1', 'Kalevi'), stop('2', 'Kalevipoja'), stop('3', 'Hobujaama')]

const geo = {
  status: 'idle',
  position: null,
  request: vi.fn(),
} as unknown as GeoState & { request: () => Promise<never> }

/** The view with the query and the open state held by a parent, as App.tsx does. */
function Harness({ initialQuery = '', initialOpen = false }: { initialQuery?: string; initialOpen?: boolean }) {
  const [query, setQuery] = useState(initialQuery)
  const [open, setOpen] = useState(initialOpen)
  const [memory] = useState<SearchMemory>(() => {
    let last: string | null = null
    return { get: () => last, set: (s) => void (last = s) }
  })
  return (
    <NearbyStopsView
      stops={STOPS}
      stopsError={false}
      onRetryStops={async () => true}
      geo={geo}
      query={query}
      onQueryChange={setQuery}
      searchOpen={open}
      onSearchOpenChange={setOpen}
      onSelect={vi.fn()}
      headingRef={{ current: null }}
      lastSearchAnnouncement={memory}
    />
  )
}

const toggle = () => screen.getByRole('button', { name: 'Otsi peatust' })

/**
 * The search count's own timers (window.setTimeout with the typing pause).
 * vi.getTimerCount() is no use here: React's scheduler queues its work on
 * faked timers too.
 */
function searchTimers() {
  const spy = vi.spyOn(window, 'setTimeout')
  return () => spy.mock.calls.filter(([, ms]) => ms === SEARCH_ANNOUNCE_DELAY_MS).length
}

describe('the search disclosure (12 December 2026)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('starts closed: no field, no results, and no search timer even with a query kept from before', () => {
    const started = searchTimers()
    render(<Harness initialQuery="Kalev" />)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    const region = document.getElementById(toggle().getAttribute('aria-controls') ?? '')
    expect(region).not.toBeNull()
    expect(region).toHaveAttribute('hidden')
    expect(region).toBeEmptyDOMElement()
    expect(screen.queryByRole('searchbox')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(started()).toBe(0)
    expect(screen.getByRole('status')).toHaveTextContent('')
  })

  it('opens on a click with focus in the field, rendered within the same click', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    // No act or timer advance between the click and this check: the field is there and focused at once.
    expect(screen.getByRole('searchbox', { name: 'Peatuse nimi' })).toHaveFocus()
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('search')).toBeInTheDocument()
  })

  it('closes with focus on the button, keeps the query, and stops the pending count', () => {
    const started = searchTimers()
    render(<Harness />)
    fireEvent.click(toggle())
    const field = screen.getByRole('searchbox', { name: 'Peatuse nimi' })
    fireEvent.change(field, { target: { value: 'Kalev' } })
    expect(started()).toBe(1)
    fireEvent.click(toggle())
    expect(toggle()).toHaveFocus()
    expect(screen.queryByRole('searchbox')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    // The pending count was cancelled and no new one started while closed.
    expect(started()).toBe(1)
    expect(screen.getByRole('status')).toHaveTextContent('')
    fireEvent.click(toggle())
    expect(screen.getByRole('searchbox', { name: 'Peatuse nimi' })).toHaveValue('Kalev')
    expect(screen.getByRole('heading', { level: 2, name: '2 peatust leitud' })).toBeInTheDocument()
  })
})

describe('Escape closes the open search disclosure (Jakob, 12 December 2026)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  /** Opens the search, types "Kalev" and returns the count timers started so far. */
  function openWithQuery() {
    const started = searchTimers()
    render(<Harness />)
    fireEvent.click(toggle())
    fireEvent.change(screen.getByRole('searchbox', { name: 'Peatuse nimi' }), { target: { value: 'Kalev' } })
    expect(started()).toBe(1)
    return started
  }

  /** After Escape: closed, focus on the button, nothing announced, no count timer, the text kept. */
  function expectClosedLikeTheButton(started: () => number, escape: KeyboardEvent) {
    // The browser's own Escape (Chromium clears a search field) is prevented.
    expect(escape.defaultPrevented).toBe(true)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(toggle()).toHaveFocus()
    expect(screen.queryByRole('searchbox')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(started()).toBe(1)
    expect(screen.getByRole('status')).toHaveTextContent('')
    fireEvent.click(toggle())
    expect(screen.getByRole('searchbox', { name: 'Peatuse nimi' })).toHaveValue('Kalev')
  }

  /** Dispatches Escape on an element and returns the event, to see whether its default was prevented. */
  function pressEscape(target: Element): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      target.dispatchEvent(event)
    })
    return event
  }

  it('from the search field, with the browser default (clearing the field) prevented', () => {
    const started = openWithQuery()
    expectClosedLikeTheButton(started, pressEscape(screen.getByRole('searchbox', { name: 'Peatuse nimi' })))
  })

  it('from a result link', () => {
    const started = openWithQuery()
    const link = screen.getByRole('list', { name: '2 peatust leitud' }).querySelector('a')!
    link.focus()
    expectClosedLikeTheButton(started, pressEscape(link))
  })

  it('from the expanded button itself', () => {
    const started = openWithQuery()
    toggle().focus()
    expectClosedLikeTheButton(started, pressEscape(toggle()))
  })

  it('does nothing while the disclosure is closed, and lets the event go on', () => {
    render(<Harness initialQuery="Kalev" />)
    toggle().focus()
    const event = pressEscape(toggle())
    expect(event.defaultPrevented).toBe(false)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(toggle()).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent('')
  })

  it('leaves Escape outside the disclosure alone, and other keys inside it', () => {
    render(<Harness initialOpen />)
    const outside = screen.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })
    expect(pressEscape(outside).defaultPrevented).toBe(false)
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    const field = screen.getByRole('searchbox', { name: 'Peatuse nimi' })
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    act(() => {
      field.dispatchEvent(enter)
    })
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
  })
})
