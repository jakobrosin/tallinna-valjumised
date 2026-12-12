import { describe, expect, it } from 'vitest'
import { compareLineNames, groupLinesByMode } from './lineGroups'
import type { StopLine } from './stops'

const l = (name: string, mode: string): StopLine => ({ name, mode })

describe('groupLinesByMode', () => {
  it('orders groups tram, trol, bus, train and sorts lines numerically', () => {
    const groups = groupLinesByMode([
      l('67', 'bus'),
      l('3', 'tram'),
      l('5', 'bus'),
      l('1', 'tram'),
      l('Elron', 'train'),
      l('2', 'tram'),
      l('72', 'trol'),
    ])
    expect(groups).toEqual([
      { mode: 'tram', lines: ['1', '2', '3'] },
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
    expect(groupLinesByMode([l('4', 'tram')])).toEqual([{ mode: 'tram', lines: ['4'] }])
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

  it('puts names without a leading number after numbered ones', () => {
    expect(sorted(['Elron', '5', 'A1', '12'])).toEqual(['5', '12', 'A1', 'Elron'])
  })

  it('orders leading zeros by value and stays stable for equal values', () => {
    expect(compareLineNames('07', '7')).not.toBe(0)
    expect(sorted(['10', '07', '5'])).toEqual(['5', '07', '10'])
  })
})
