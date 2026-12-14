import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Stop } from '../lib/stops'
import { StopList } from './StopList'

const hobujaama: Stop = {
  id: '1',
  liveId: '1',
  code: '',
  name: 'Hobujaama',
  lat: 0,
  lon: 0,
  lines: [
    { name: '67', mode: 'bus' },
    { name: 'T3', mode: 'tram' },
    { name: '5', mode: 'bus' },
    { name: 'T1', mode: 'tram' },
    { name: 'T2', mode: 'tram' },
  ],
  moreLines: true,
  directions: ['Kopli', 'Ülemiste'],
  moreDirections: false,
}

const lennujaam: Stop = { ...hobujaama, id: '2', liveId: '2', name: 'Lennujaam', lines: [{ name: 'T4', mode: 'tram' }], moreLines: false, directions: ['Kadriorg'] }

/**
 * The visible parts of a link, line by line, joined with commas: what a
 * sighted user reads. The label must be exactly this (Label in Name).
 */
function visibleParts(el: HTMLElement) {
  return [...el.querySelectorAll('.stop-link-parts > span')].map((part) => (part.textContent ?? '').trim()).join(', ')
}

/** The link's accessible name, which is its aria-label. */
function linkText(el: HTMLElement) {
  const label = el.getAttribute('aria-label') ?? ''
  expect(label).toBe(visibleParts(el))
  return label
}

describe('StopList', () => {
  afterEach(cleanup)

  it('gives each stop one link whose text is name, directions, distance, then lines', () => {
    render(
      <>
        <h1 id="h">Lähimad peatused</h1>
        <StopList items={[{ stop: hobujaama, distanceMetres: 238 }]} onSelect={vi.fn()} labelledBy="h" list="nearby" />
      </>,
    )
    const link = screen.getByRole('link')
    const name = 'Hobujaama, suunas Kopli, Ülemiste, 240 meetrit, trammid T1, T2, T3, bussid 5, 67 ja veel'
    expect(linkText(link)).toBe(name)
    expect(link).toHaveAccessibleName(name)
    expect(link).not.toHaveTextContent('·')
    // The visible parts are one wrapper hidden from assistive technology; no
    // invisible commas remain, and nothing else inside is hidden or focusable.
    expect(link.querySelectorAll('[aria-hidden="true"]')).toHaveLength(1)
    expect(link.firstElementChild).toHaveAttribute('aria-hidden', 'true')
    expect(link.querySelector('.line-end-comma')).toBeNull()
    expect(link.textContent).toBe('Hobujaamasuunas Kopli, Ülemiste, 240 meetrit' + 'trammid T1, T2, T3, bussid 5, 67 ja veel')
    expect(link.querySelector('a, button, [tabindex]')).toBeNull()
    expect(screen.getByRole('list', { name: 'Lähimad peatused' })).toHaveAttribute('role', 'list')
  })

  it('uses the singular for one line and leaves out the distance in search results', () => {
    render(<StopList items={[{ stop: lennujaam }]} onSelect={vi.fn()} labelledBy="x" list="search" />)
    const link = screen.getByRole('link')
    expect(linkText(link)).toBe('Lennujaam, suunas Kadriorg, tramm T4')
    expect(link).toHaveAttribute('data-list', 'search')
  })

  it('writes approximate distances with "umbes" rounded to 100 metres', () => {
    render(
      <StopList
        items={[{ stop: lennujaam, distanceMetres: 176 }]}
        onSelect={vi.fn()}
        labelledBy="x"
        list="nearby"
        approximate
      />,
    )
    expect(linkText(screen.getByRole('link'))).toBe('Lennujaam, suunas Kadriorg, umbes 200 meetrit, tramm T4')
  })

  it('ends cut directions with "ja teised" (decision D8)', () => {
    const cut: Stop = { ...lennujaam, directions: ['Väike-Õismäe', 'Pelguranna', 'Landi'], moreDirections: true }
    render(<StopList items={[{ stop: cut }]} onSelect={vi.fn()} labelledBy="x" list="search" />)
    expect(linkText(screen.getByRole('link'))).toBe('Lennujaam, suunas Väike-Õismäe, Pelguranna, Landi ja teised, tramm T4')
  })

  it('reads well with no directions and no lines', () => {
    const bare: Stop = { ...hobujaama, lines: [], moreLines: false, directions: [] }
    render(<StopList items={[{ stop: bare, distanceMetres: 90 }]} onSelect={vi.fn()} labelledBy="x" list="nearby" />)
    expect(linkText(screen.getByRole('link'))).toBe('Hobujaama, 90 meetrit')
  })

  it('renders stop names as text, not markup', () => {
    const evil: Stop = { ...lennujaam, name: '<img src=x onerror=alert(1)>' }
    const { container } = render(<StopList items={[{ stop: evil }]} onSelect={vi.fn()} labelledBy="x" list="search" />)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('link')).toHaveTextContent('<img src=x onerror=alert(1)>')
    expect(screen.getByRole('link')).toHaveAccessibleName(/^<img src=x onerror=alert\(1\)>, /)
  })
})
