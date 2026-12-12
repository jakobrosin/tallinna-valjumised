// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { groupLinesByMode } from './lineGroups'
import { stopsSharingNameAndDirections } from './sameName'
import { parseStopsAsset, type Stop } from './stops'
import { et } from '../i18n/et'

const realStops = parseStopsAsset(JSON.parse(readFileSync(resolve(__dirname, '../../public/stops.json'), 'utf8')))

const s = (id: string, name: string, directions: string[], moreDirections = false): Stop => ({
  id,
  liveId: id,
  code: '',
  name,
  lat: 0,
  lon: 0,
  lines: [],
  moreLines: false,
  directions,
  moreDirections,
})

describe('stopsSharingNameAndDirections (decision D8)', () => {
  it('marks every stop whose name and directions another stop shares, order and the cut flag ignored', () => {
    const out = stopsSharingNameAndDirections([
      s('1', 'Vabaduse väljak', ['Viru keskus', 'Balti jaam']),
      s('2', 'Vabaduse väljak', ['Balti jaam', 'Viru keskus'], true),
      s('3', 'Vabaduse väljak', ['Kadriorg']),
      s('4', 'Hobujaama', ['Viru keskus', 'Balti jaam']),
      s('5', 'Seli', []),
      s('6', 'Seli', []),
    ])
    expect([...out].sort()).toEqual(['1', '2', '5', '6'])
  })

  it('marks nothing when every name is unique', () => {
    expect(stopsSharingNameAndDirections([s('1', 'A', ['X']), s('2', 'B', ['X'])]).size).toBe(0)
  })

  it('finds the two Vabaduse väljak platforms towards Viru keskus and Balti jaam in the committed list', () => {
    const marked = stopsSharingNameAndDirections(realStops)
    const vabaduse = realStops.filter((x) => x.name === 'Vabaduse väljak')
    expect(vabaduse.length).toBeGreaterThan(2)
    const pair = vabaduse.filter((x) => marked.has(x.id))
    expect(pair.map((x) => x.directions.join(', '))).toEqual(['Viru keskus, Balti jaam', 'Viru keskus, Balti jaam'])
    // Their identity lines differ only by the lines, and now they do differ.
    const identities = pair.map((x) =>
      et.stop.identity(x.directions, x.moreDirections, groupLinesByMode(x.lines), x.moreLines, true),
    )
    for (const text of identities) expect(text).toMatch(/^Suunas Viru keskus, Balti jaam\. Bussid \d/)
    expect(new Set(identities).size).toBe(2)
    // The other Vabaduse väljak platforms keep the directions alone.
    expect(vabaduse.filter((x) => !marked.has(x.id)).length).toBe(vabaduse.length - 2)
  })

  it('marks a small share of the committed list, in pairs or larger groups', () => {
    const marked = stopsSharingNameAndDirections(realStops)
    // 28 stops in 14 groups in December 2026; a jump means the directions data changed shape.
    expect(marked.size).toBeGreaterThan(10)
    expect(marked.size).toBeLessThan(100)
  })
})
