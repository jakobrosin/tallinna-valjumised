import { describe, expect, it } from 'vitest'
import { et } from '../i18n/et'
import { APPROXIMATE_ACCURACY_METRES, isApproximate, roundDistance } from './distance'

const text = (m: number, approximate = false) => et.stopLink.distance(roundDistance(m, approximate))

describe('roundDistance, exact location', () => {
  it('never says 0 metres: anything under 15 metres is 10', () => {
    expect(text(0)).toBe('10 meetrit')
    expect(text(4)).toBe('10 meetrit')
    expect(text(14.9)).toBe('10 meetrit')
  })
  it('rounds to the nearest 10 metres from 15 metres', () => {
    expect(text(15)).toBe('20 meetrit')
    expect(text(176)).toBe('180 meetrit')
    expect(text(240)).toBe('240 meetrit')
    expect(text(994)).toBe('990 meetrit')
  })
  it('switches to kilometres on the rounded value, so 995 to 999 metres never read 1000 metres', () => {
    for (const m of [995, 996, 999, 1000]) expect(text(m)).toBe('1,0 kilomeetrit')
    expect(text(1049)).toBe('1,0 kilomeetrit')
    expect(text(1050)).toBe('1,1 kilomeetrit')
    expect(text(1449)).toBe('1,4 kilomeetrit')
    expect(text(1500)).toBe('1,5 kilomeetrit')
  })
  it('returns numbers, not words, so another language can word them', () => {
    expect(roundDistance(180)).toEqual({ unit: 'metres', value: 180, approximate: false })
    expect(roundDistance(1400)).toEqual({ unit: 'kilometres', tenths: 14, approximate: false })
  })
  it('treats a missing or negative distance as the minimum', () => {
    expect(text(Number.NaN)).toBe('10 meetrit')
    expect(text(-5)).toBe('10 meetrit')
  })
})

describe('roundDistance, approximate location', () => {
  it('says "umbes" and rounds to 100 metres, at least 100', () => {
    expect(text(10, true)).toBe('umbes 100 meetrit')
    expect(text(149, true)).toBe('umbes 100 meetrit')
    expect(text(176, true)).toBe('umbes 200 meetrit')
    expect(text(949, true)).toBe('umbes 900 meetrit')
  })
  it('switches to kilometres once the rounded value reaches 1000', () => {
    expect(text(950, true)).toBe('umbes 1,0 kilomeetrit')
    expect(text(1200, true)).toBe('umbes 1,2 kilomeetrit')
  })
})

describe('distance wording (decision D7)', () => {
  it('uses the partitive singular after every number the rounding can give', () => {
    // Metres are always 10 or more and kilometres always carry a decimal, so "meeter" and "kilomeeter" never occur.
    for (let m = 0; m <= 1600; m += 7) {
      for (const approximate of [false, true]) {
        const t = text(m, approximate)
        expect(t, t).toMatch(/^(umbes )?(\d{2,3} meetrit|\d,\d kilomeetrit)$/)
        expect(t.startsWith('umbes ')).toBe(approximate)
      }
    }
  })
  it('has no "kaugusel" any more', () => {
    expect(text(240)).toBe('240 meetrit')
    expect(text(176, true)).toBe('umbes 200 meetrit')
    expect(text(1449)).toBe('1,4 kilomeetrit')
    expect(text(1200, true)).toBe('umbes 1,2 kilomeetrit')
  })
})

describe('isApproximate', () => {
  it('is true only for an accuracy worse than 100 metres (decision D9)', () => {
    expect(APPROXIMATE_ACCURACY_METRES).toBe(100)
    expect(isApproximate(100)).toBe(false)
    expect(isApproximate(101)).toBe(true)
    expect(isApproximate(65)).toBe(false)
    expect(isApproximate(20)).toBe(false)
    expect(isApproximate(undefined)).toBe(false)
    expect(isApproximate(null)).toBe(false)
  })
})
