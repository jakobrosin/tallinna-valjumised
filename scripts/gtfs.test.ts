import { describe, expect, it } from 'vitest'
import { GtfsValidationError, MAX_DIRECTIONS_PER_STOP, MAX_LINES_PER_STOP, enrichStops, parseCsv, stopsFromCsv } from './gtfs.ts'

const header = 'stop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon,stop_url,location_type,parent_station,thoreb_id\n'

describe('parseCsv', () => {
  it('handles BOM, quotes, escaped quotes and CRLF', () => {
    const rows = parseCsv('﻿a,b\r\n1,"x, ""y"""\r\n\r\n')
    expect(rows).toEqual([
      ['a', 'b'],
      ['1', 'x, "y"'],
    ])
  })
})

describe('stopsFromCsv', () => {
  it('converts valid rows to compact stops with the thoreb_id as live id', () => {
    const { stops, skipped, liveIdFallbacks } = stopsFromCsv(
      '﻿' + header + '162013,47234-1,"Lutsu",,59.41135,24.60940,,,,6714\n12208,20813-3,"Harkujärve",,59.41271,24.60674,,0,,12208\n',
    )
    expect(stops).toEqual([
      ['162013', '47234-1', 'Lutsu', 59.41135, 24.6094, [], [], false, false, '6714'],
      ['12208', '20813-3', 'Harkujärve', 59.41271, 24.60674, [], [], false, false, '12208'],
    ])
    expect(skipped).toEqual([])
    expect(liveIdFallbacks).toBe(0)
  })

  it('falls back to stop_id when thoreb_id is blank, not a number or missing from the row', () => {
    const { stops, liveIdFallbacks } = stopsFromCsv(
      header +
        '138215,c,"Lennujaam",,59.4,24.7,,,,708\n' +
        '1,c,"Blank",,59.4,24.7,,,,\n' +
        '2,c,"Spaces",,59.4,24.7,,,,  \n' +
        '3,c,"Junk",,59.4,24.7,,,,12a\n' +
        '4,c,"Negative",,59.4,24.7,,,,-5\n' +
        '5,c,"Short row",,59.4,24.7\n' +
        '6,c,"Padded",,59.4,24.7,,,, 77 \n',
    )
    expect(stops.map((s) => [s[0], s[9]])).toEqual([
      ['138215', '708'],
      ['1', '1'],
      ['2', '2'],
      ['3', '3'],
      ['4', '4'],
      ['5', '5'],
      ['6', '77'],
    ])
    expect(liveIdFallbacks).toBe(5)
  })

  it('uses stop_id as live id when the thoreb_id column is missing', () => {
    const { stops, liveIdFallbacks } = stopsFromCsv('stop_id,stop_code,stop_name,stop_lat,stop_lon\n9,c,"A",59.4,24.7\n')
    expect(stops[0][9]).toBe('9')
    expect(liveIdFallbacks).toBe(1)
  })

  it('skips stations, bad coordinates, duplicates and nameless rows', () => {
    const { stops, skipped } = stopsFromCsv(
      header +
        '1,c,"A",,59.4,24.7,,1,,\n' +
        '2,c,"B",,abc,24.7,,,,\n' +
        '3,c,"C",,59.4,24.7,,,,\n' +
        '3,c,"C again",,59.4,24.7,,,,\n' +
        '4,c,"",,59.4,24.7,,,,\n',
    )
    expect(stops.map((s) => s[0])).toEqual(['3'])
    expect(skipped).toHaveLength(4)
  })

  it('fails loudly when required columns are missing', () => {
    expect(() => stopsFromCsv('stop_id,stop_name\n1,A\n')).toThrow(GtfsValidationError)
    expect(() => stopsFromCsv('stop_id,stop_name\n1,A\n')).toThrow(/stop_code, stop_lat, stop_lon/)
  })

  it('fails loudly when the feed is empty', () => {
    expect(() => stopsFromCsv('')).toThrow(/empty/)
    expect(() => stopsFromCsv(header)).toThrow(/no usable stops/)
  })
})

describe('enrichStops', () => {
  const routes = 'route_id,route_short_name,route_long_name,route_type\nr1,"42","A - B",3\nr2,"T3","C - D",900\n'
  const trips =
    'route_id,service_id,trip_id,trip_headsign,direction_id\nr1,s,t1,"Priisle",0\nr1,s,t2,"Priisle",0\nr1,s,t3,"Väike-Õismäe",1\nr2,s,t4,"Kadriorg",0\n'
  // Every trip ends at stop "end", which is not counted for any of them.
  const stopTimes =
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
    't1,05:00:00,05:00:00,1280,1\nt1,05:10:00,05:10:00,end,2\n' +
    't2,06:00:00,06:00:00,1280,1\nt2,06:10:00,06:10:00,end,2\n' +
    't3,07:00:00,07:00:00,1282,1\nt3,07:10:00,07:10:00,end,2\n' +
    't4,08:00:00,08:00:00,1280,1\nt4,08:10:00,08:10:00,end,2\n'

  it('adds lines with their mode by frequency and the most common headsigns', () => {
    const { stops } = stopsFromCsv(header + '1280,c,"V",,59.4,24.7,,,,\n1282,c,"V",,59.4,24.7,,,,\n9,c,"Lonely",,59.4,24.7,,,,\n')
    const { enriched } = enrichStops(stops, { routes, trips, stopTimes })
    expect(enriched).toBe(2)
    expect(stops[0][5]).toEqual([
      ['42', 'bus'],
      ['T3', 'tram'],
    ])
    expect(stops[0][6]).toEqual(['Priisle', 'Kadriorg'])
    expect(stops[0][7]).toBe(false)
    expect(stops[0][8]).toBe(false)
    expect(stops[1][5]).toEqual([['42', 'bus']])
    expect(stops[1][6]).toEqual(['Väike-Õismäe'])
    expect(stops[2][5]).toEqual([])
    expect(stops[2][7]).toBe(false)
  })

  it('keeps bus 1 and tram T1 apart by name and maps trolleybuses', () => {
    const r =
      'route_id,route_short_name,route_long_name,route_type\n' +
      'b1,"1","A - B",3\nt1,"T1","Kopli - Kadriorg",900\ntr,"72","Mustamäe - Kopli",800\n'
    const tr = 'route_id,service_id,trip_id,trip_headsign\nb1,s,x1,A\nb1,s,x2,A\nt1,s,x3,K\ntr,s,x4,M\n'
    const st = 'trip_id,stop_id,stop_sequence\nx1,5,1\nx1,6,2\nx2,5,1\nx2,6,2\nx3,5,1\nx3,6,2\nx4,5,1\nx4,6,2\n'
    const { stops } = stopsFromCsv(header + '5,c,"V",,59.4,24.7,,,,\n')
    enrichStops(stops, { routes: r, trips: tr, stopTimes: st })
    expect(stops[0][5]).toEqual([
      ['1', 'bus'],
      ['T1', 'tram'],
      ['72', 'trol'],
    ])
  })

  it('flags a stop whose line list was cut', () => {
    const n = MAX_LINES_PER_STOP + 2
    let r = 'route_id,route_short_name,route_type\n'
    let tr = 'route_id,trip_id\n'
    let st = 'trip_id,stop_id\n'
    for (let i = 1; i <= n; i++) {
      r += `r${i},${i},3\n`
      // Line i has i trips, so the busiest lines are the highest numbers.
      for (let k = 0; k < i; k++) {
        tr += `r${i},t${i}_${k}\n`
        st += `t${i}_${k},7\n`
      }
    }
    // A second stop served by exactly MAX_LINES_PER_STOP lines is not cut.
    for (let i = 1; i <= MAX_LINES_PER_STOP; i++) st += `t${i}_0,8\n`
    const { stops } = stopsFromCsv(header + '7,c,"Busy",,59.4,24.7,,,,\n8,c,"Full",,59.4,24.7,,,,\n')
    enrichStops(stops, { routes: r, trips: tr, stopTimes: st })
    expect(stops[0][5]).toHaveLength(MAX_LINES_PER_STOP)
    expect(stops[0][5][0]).toEqual([String(n), 'bus'])
    expect(stops[0][7]).toBe(true)
    expect(stops[1][5]).toHaveLength(MAX_LINES_PER_STOP)
    expect(stops[1][7]).toBe(false)
  })

  it('flags a stop whose directions list was cut', () => {
    const n = MAX_DIRECTIONS_PER_STOP + 1
    let tr = 'route_id,trip_id,trip_headsign\n'
    let st = 'trip_id,stop_id\n'
    for (let i = 1; i <= n; i++) {
      tr += `r,t${i},Place ${i}\n`
      st += `t${i},7\n`
      if (i <= MAX_DIRECTIONS_PER_STOP) st += `t${i},8\n`
    }
    const { stops } = stopsFromCsv(header + '7,c,"Busy",,59.4,24.7,,,,\n8,c,"Full",,59.4,24.7,,,,\n')
    enrichStops(stops, { routes: 'route_id,route_short_name,route_type\nr,1,3\n', trips: tr, stopTimes: st })
    expect(stops[0][6]).toHaveLength(MAX_DIRECTIONS_PER_STOP)
    expect(stops[0][8]).toBe(true)
    expect(stops[1][6]).toHaveLength(MAX_DIRECTIONS_PER_STOP)
    expect(stops[1][8]).toBe(false)
  })

  it("does not count a trip's final stop, so a terminus does not list itself as a direction", () => {
    const r = 'route_id,route_short_name,route_type\nt2,"T2",900\n'
    // Trip a runs Kopli → Lennujaam, trip b Lennujaam → Kopli; the sequences are not in file order.
    const tr = 'route_id,trip_id,trip_headsign\nt2,a,Lennujaam\nt2,b,Kopli\n'
    const st =
      'trip_id,stop_id,stop_sequence\n' +
      'a,kopli,1\na,lennujaam,10\na,mid,5\n' +
      'b,lennujaam,1\nb,mid,5\nb,kopli,10\n'
    const { stops } = stopsFromCsv(
      header + 'kopli,c,"Kopli",,59.4,24.7,,,,\nlennujaam,c,"Lennujaam",,59.4,24.7,,,,\nmid,c,"Mid",,59.4,24.7,,,,\n',
    )
    enrichStops(stops, { routes: r, trips: tr, stopTimes: st })
    expect(stops[0][6]).toEqual(['Lennujaam'])
    expect(stops[1][6]).toEqual(['Kopli'])
    expect(stops[2][6]).toEqual(['Kopli', 'Lennujaam'])
    expect(stops.map((s) => s[5])).toEqual([[['T2', 'tram']], [['T2', 'tram']], [['T2', 'tram']]])
  })

  it('counts the first call of a loop trip but not its final call at the same stop', () => {
    const tr = 'route_id,trip_id,trip_headsign\nr,loop,Ring\n'
    const st = 'trip_id,stop_id,stop_sequence\nloop,home,1\nloop,far,2\nloop,home,3\n'
    const { stops } = stopsFromCsv(header + 'home,c,"Home",,59.4,24.7,,,,\nfar,c,"Far",,59.4,24.7,,,,\n')
    enrichStops(stops, { routes: 'route_id,route_short_name,route_type\nr,9,3\n', trips: tr, stopTimes: st })
    expect(stops[0][6]).toEqual(['Ring'])
    expect(stops[1][6]).toEqual(['Ring'])
  })

  it('skips stop_times where boarding is not allowed (pickup_type 1)', () => {
    const tr = 'route_id,trip_id,trip_headsign\nr,a,Viimsi\nr,b,Viimsi\n'
    const st =
      'trip_id,stop_id,stop_sequence,pickup_type,drop_off_type\n' +
      'a,1,1,0,0\na,arrive,2,1,0\na,2,3,0,0\na,end,4,0,0\n' +
      'b,1,1,,0\nb,arrive,2, 1 ,0\nb,2,3,2,0\nb,end,4,0,0\n'
    const { stops } = stopsFromCsv(header + '1,c,"A",,59.4,24.7,,,,\narrive,c,"B",,59.4,24.7,,,,\n2,c,"C",,59.4,24.7,,,,\n')
    const { enriched } = enrichStops(stops, { routes: 'route_id,route_short_name,route_type\nr,1,3\n', trips: tr, stopTimes: st })
    expect(stops[1][5]).toEqual([])
    expect(stops[1][6]).toEqual([])
    // Blank pickup_type and pickup_type 2 (phone the agency) still allow boarding.
    expect(stops[0][6]).toEqual(['Viimsi'])
    expect(stops[2][6]).toEqual(['Viimsi'])
    expect(enriched).toBe(2)
  })

  it('counts a call whose stop_sequence is missing or not a number', () => {
    const tr = 'route_id,trip_id,trip_headsign\nr,a,X\n'
    const st = 'trip_id,stop_id,stop_sequence\na,1,\na,2,abc\na,3,2\n'
    const { stops } = stopsFromCsv(header + '1,c,"A",,59.4,24.7,,,,\n2,c,"B",,59.4,24.7,,,,\n3,c,"C",,59.4,24.7,,,,\n')
    enrichStops(stops, { routes: 'route_id,route_short_name,route_type\nr,1,3\n', trips: tr, stopTimes: st })
    expect(stops.map((s) => s[6])).toEqual([['X'], ['X'], []])
  })

  it('marks routes with an unknown or missing route_type as other', () => {
    const r = 'route_id,route_short_name\nq,"9"\n'
    const tr = 'route_id,trip_id\nq,z\n'
    const st = 'trip_id,stop_id\nz,5\n'
    const { stops } = stopsFromCsv(header + '5,c,"V",,59.4,24.7,,,,\n')
    enrichStops(stops, { routes: r, trips: tr, stopTimes: st })
    expect(stops[0][5]).toEqual([['9', 'other']])
  })

  it('tolerates missing optional files', () => {
    const { stops } = stopsFromCsv(header + '1280,c,"V",,59.4,24.7,,,,\n')
    expect(enrichStops(stops, {})).toEqual({ enriched: 0 })
    expect(stops[0][5]).toEqual([])
  })
})

