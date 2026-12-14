import { describe, expect, it } from 'vitest'
import { compareLineNames, groupLinesByMode } from './lineGroups'
import type { StopLine } from './stops'

const l = (name: string, mode: string): StopLine => ({ name, mode })

describe('groupLinesByMode', () => {
  it('orders groups tram, trol, bus, train and sorts lines numerically', () => {
    const groups = groupLinesByMode([
      l('67', 'bus'),
      l('T3', 'tram'),
      l('5', 'bus'),
      l('T1', 'tram'),
      l('Elron', 'train'),
      l('T2', 'tram'),
      l('72', 'trol'),
    ])
    expect(groups).toEqual([
      { mode: 'tram', lines: ['T1', 'T2', 'T3'] },
      { mode: 'trol', lines: ['72'] },
      { mode: 'bus', lines: ['5', '67'] },
      { mode: 'train', lines: ['Elron'] },
    ])
  })

  it('puts unknown modes last, alphabetically by code', () => {
    const groups = groupLinesByMode([l('9', 'other'), l('1', 'ferry'), l('5', 'bus')])
    expect(groups.map((g) => g.mode)).toEqual(['bus', 'ferry', 'other'])
  })

  it('returns no groups for a stop without lines', () => {
    expect(groupLinesByMode([])).toEqual([])
  })

  it('keeps one group for a single line', () => {
    expect(groupLinesByMode([l('T4', 'tram')])).toEqual([{ mode: 'tram', lines: ['T4'] }])
  })

  it('drops duplicate names within a mode but keeps the same name across modes', () => {
    expect(groupLinesByMode([l('1', 'bus'), l('1', 'tram'), l('1', 'bus')])).toEqual([
      { mode: 'tram', lines: ['1'] },
      { mode: 'bus', lines: ['1'] },
    ])
  })

  it('does not change its input', () => {
    const input = [l('10', 'bus'), l('2', 'bus')]
    groupLinesByMode(input)
    expect(input.map((x) => x.name)).toEqual(['10', '2'])
  })
})

describe('compareLineNames', () => {
  const sorted = (names: string[]) => [...names].sort(compareLineNames)

  it('sorts by number, not by text', () => {
    expect(sorted(['10', '2', '1', '100', '21'])).toEqual(['1', '2', '10', '21', '100'])
  })

  it('places a suffixed line right after its base number', () => {
    expect(sorted(['25', '24A', '24', '3', '24B'])).toEqual(['3', '24', '24A', '24B', '25'])
    expect(sorted(['8A', '9', '8'])).toEqual(['8', '8A', '9'])
  })

  it('sorts tram names by their number, so T2 comes before T10', () => {
    expect(sorted(['T10', 'T2', 'T1', 'T6'])).toEqual(['T1', 'T2', 'T6', 'T10'])
  })

  it('ignores the case of the letter before the number', () => {
    expect(sorted(['t4', 'T3', 't1', 'T2'])).toEqual(['t1', 'T2', 'T3', 't4'])
  })

  it('keeps letter suffixes after the base name, with or without a prefix', () => {
    expect(sorted(['T4B', 'T10', 'T4', 'T4A', 'T3'])).toEqual(['T3', 'T4', 'T4A', 'T4B', 'T10'])
  })

  it('puts plain numbers before prefixed ones, and names with no number last', () => {
    expect(sorted(['Elron', 'T1', '5', 'A1', '12'])).toEqual(['5', '12', 'A1', 'T1', 'Elron'])
  })

  it('orders leading zeros by value and stays stable for equal values', () => {
    expect(compareLineNames('07', '7')).not.toBe(0)
    expect(sorted(['10', '07', '5'])).toEqual(['5', '07', '10'])
  })
})
