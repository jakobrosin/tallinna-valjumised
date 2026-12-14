import { describe, expect, it } from 'vitest'
import type { ArrivalView, DepartureRow } from '../lib/departures'
import { groupLinesByMode } from '../lib/lineGroups'
import type { StopLine } from '../lib/stops'
import { et } from './et'

const SYMBOLS = /[·:;/|]/

function row(next: ArrivalView, following: ArrivalView | null, extra: Partial<DepartureRow> = {}): DepartureRow {
  return { key: 'k', mode: 'bus', line: '21', destination: 'Landi', stale: false, next, following, ...extra }
}
const min = (minutes: number, scheduled = false): ArrivalView => ({ kind: 'minutes', minutes, scheduled })
const clock = (hhmm: string, scheduled = false): ArrivalView => ({ kind: 'clock', hhmm, scheduled })
const now: ArrivalView = { kind: 'now', scheduled: false }

describe('status line', () => {
  it('says "just now" for the whole first minute, then whole minutes, never seconds', () => {
    expect(et.stop.statusLive(0)).toBe('Reaalajas. Uuendatud just praegu.')
    expect(et.stop.statusLive(59)).toBe('Reaalajas. Uuendatud just praegu.')
    expect(et.stop.statusLive(60)).toBe('Reaalajas. Uuendatud 1 minut tagasi.')
    expect(et.stop.statusLive(179)).toBe('Reaalajas. Uuendatud 2 minutit tagasi.')
    expect(et.stop.statusLive(179)).not.toMatch(/sekund/)
  })
  it('reports a failed refresh without changing state', () => {
    // The state word leads.
    expect(et.stop.statusLiveAfterFailure(10)).toBe('Reaalajas. Uuendatud just praegu. Viimane katse ebaõnnestus.')
    expect(et.stop.statusLiveAfterFailure(70)).toBe('Reaalajas. Uuendatud 1 minut tagasi. Viimane katse ebaõnnestus.')
    expect(et.stop.statusLiveAfterFailure(150)).toBe('Reaalajas. Uuendatud 2 minutit tagasi. Viimane katse ebaõnnestus.')
    for (const s of [0, 10, 59, 60, 61, 125, 3000]) expect(et.stop.statusLiveAfterFailure(s)).not.toMatch(/uuendus ebaõnnestus/)
    // While paused the status line keeps the last update time; the announcement stays short.
    expect(et.stop.statusPaused('17:43')).toBe('Uuendamine on peatatud. Uuendatud kell 17:43. Jätkamiseks vajuta Uuenda.')
    expect(et.stop.statusPaused(null)).toBe('Uuendamine on peatatud. Jätkamiseks vajuta Uuenda.')
    expect(et.stop.paused).toBe('Uuendamine on peatatud. Jätkamiseks vajuta Uuenda.')
  })
  it('says plainly that the data is stale, with the clock time, separated by full stops', () => {
    expect(et.stop.statusStale('6:05')).toBe('Andmed on aegunud. Uuendatud kell 6:05.')
    expect(et.stop.statusOfflineStale('17:43')).toBe('Oled võrguühenduseta. Andmed on aegunud. Uuendatud kell 17:43.')
    expect(et.stop.statusStale('6:05')).not.toContain('·')
  })
})

describe('departure sentence', () => {
  it('reads two arrivals in the short form', () => {
    expect(et.stop.rowSpoken(row(min(3), min(17)))).toBe('Buss 21 suunas Landi, 3 minuti pärast, seejärel 17 minuti pärast.')
  })
  it('says "kohe" when imminent', () => {
    expect(et.stop.rowSpoken(row(now, min(9), { mode: 'tram', line: 'T4', destination: 'Lennujaam' }))).toBe(
      'Tramm T4 suunas Lennujaam, kohe, seejärel 9 minuti pärast.',
    )
  })
  it('says no later departure is known for a single arrival', () => {
    expect(et.stop.rowSpoken(row(min(3), null))).toBe('Buss 21 suunas Landi, 3 minuti pärast, hilisemat väljumist pole teada.')
  })
  it('gives the clock time an hour or more away', () => {
    expect(et.stop.rowSpoken(row(clock('18:40'), clock('19:40'), { line: '49', destination: 'Muuga' }))).toBe(
      'Buss 49 suunas Muuga, kell 18:40, seejärel kell 19:40.',
    )
  })
  it('marks schedule-only arrivals', () => {
    expect(et.stop.rowSpoken(row(min(3, true), min(17, true)))).toBe(
      'Buss 21 suunas Landi, graafiku järgi 3 minuti pärast, seejärel 17 minuti pärast.',
    )
    // Only the following arrival is schedule-only: the qualifier moves to it.
    expect(et.stop.rowSpoken(row(min(3), min(17, true)))).toBe(
      'Buss 21 suunas Landi, 3 minuti pärast, seejärel graafiku järgi 17 minuti pärast.',
    )
  })
  it('uses a generic word for an unknown mode, never the raw code', () => {
    expect(et.stop.modeName('bus')).toBe('Buss')
    expect(et.stop.modeName('TRAM')).toBe('Tramm')
    expect(et.stop.modeName('ferry')).toBe('Liin')
    expect(et.stop.rowSpoken(row(min(5), min(25), { mode: 'ferry', line: '99', destination: 'Pirita' }))).toBe(
      'Liin 99 suunas Pirita, 5 minuti pärast, seejärel 25 minuti pärast.',
    )
  })
  it('shows the visible times without labels or colons', () => {
    expect(et.stop.rowVisibleTimes(row(min(3), min(17)))).toMatchObject({ next: '3 min', after: 'seejärel 17 min' })
    expect(et.stop.rowVisibleTimes(row(now, null))).toMatchObject({ next: 'kohe', after: 'hilisemat väljumist pole teada' })
    expect(et.stop.rowVisibleTimes(row(min(3, true), clock('18:40')))).toMatchObject({
      next: 'graafiku järgi 3 min',
      after: 'seejärel kell 18:40',
    })
  })
})

describe('the visible time in parts', () => {
  const join = (p: { qualifier: string | null; prefix: string | null; figure: string; unit: string | null }) =>
    [p.qualifier, p.prefix, p.figure, p.unit].filter((x) => x !== null).join(' ')
  it('splits the figure from the words around it', () => {
    expect(et.stop.rowVisibleTimes(row(min(3), min(17))).nextParts).toEqual({ qualifier: null, prefix: null, figure: '3', unit: 'min' })
    expect(et.stop.rowVisibleTimes(row(now, null)).nextParts).toEqual({ qualifier: null, prefix: null, figure: 'kohe', unit: null })
    expect(et.stop.rowVisibleTimes(row(clock('18:40'), null)).nextParts).toEqual({
      qualifier: null,
      prefix: 'kell',
      figure: '18:40',
      unit: null,
    })
    expect(et.stop.rowVisibleTimes(row(min(3, true), min(17, true))).nextParts).toEqual({
      qualifier: 'graafiku järgi',
      prefix: null,
      figure: '3',
      unit: 'min',
    })
  })
  it('gives the following departure its lead word and the qualifier only once per row', () => {
    expect(et.stop.rowVisibleTimes(row(min(3, true), min(17, true))).afterParts).toEqual({
      lead: 'seejärel',
      time: { qualifier: null, prefix: null, figure: '17', unit: 'min' },
    })
    expect(et.stop.rowVisibleTimes(row(min(3), clock('19:40', true))).afterParts).toEqual({
      lead: 'seejärel',
      time: { qualifier: 'graafiku järgi', prefix: 'kell', figure: '19:40', unit: null },
    })
    expect(et.stop.rowVisibleTimes(row(min(3), null)).afterParts).toBeNull()
  })
  it('adds and removes no word: the parts joined are exactly the visible text', () => {
    const cases = [
      row(min(3), min(17)),
      row(now, null),
      row(now, min(9)),
      row(clock('18:40'), clock('19:40')),
      row(min(3, true), min(17, true)),
      row(min(3, true), clock('18:40')),
      row(min(3), clock('19:40', true)),
      row(clock('0:05', true), null),
    ]
    for (const r of cases) {
      const v = et.stop.rowVisibleTimes(r)
      expect(join(v.nextParts!)).toBe(v.next)
      expect(v.afterParts ? `${v.afterParts.lead} ${join(v.afterParts.time)}` : 'hilisemat väljumist pole teada').toBe(v.after)
    }
  })
  it('has no parts while stale: the stale text is one sentence', () => {
    const v = et.stop.rowVisibleTimes(row(clock('17:43'), clock('17:57'), { stale: true }))
    expect(v.nextParts).toBeNull()
    expect(v.afterParts).toBeNull()
  })
})

describe('stale departure rows', () => {
  const stale = { stale: true }
  it('starts with "Aegunud" and gives the last known plan as clock times', () => {
    expect(et.stop.rowSpoken(row(clock('17:43'), clock('17:57'), stale))).toBe(
      'Aegunud. Buss 21 suunas Landi, plaani järgi kell 17:43, seejärel kell 17:57.',
    )
    expect(et.stop.rowSpoken(row(clock('17:43'), null, stale))).toBe(
      'Aegunud. Buss 21 suunas Landi, plaani järgi kell 17:43, hilisemat väljumist pole teada.',
    )
  })
  it('keeps "graafiku järgi" for a row that never had a prediction', () => {
    expect(et.stop.rowSpoken(row(clock('17:43', true), clock('17:57', true), stale))).toBe(
      'Aegunud. Buss 21 suunas Landi, graafiku järgi kell 17:43, seejärel kell 17:57.',
    )
  })
  it('shows the same on the visible second line', () => {
    const t = et.stop.rowVisibleTimes(row(clock('17:43'), clock('17:57'), stale))
    expect(`${t.next} ${t.after}`).toBe('Aegunud. Plaani järgi kell 17:43, seejärel kell 17:57')
    const s = et.stop.rowVisibleTimes(row(clock('17:43', true), null, stale))
    expect(`${s.next} ${s.after}`).toBe('Aegunud. Graafiku järgi kell 17:43, hilisemat väljumist pole teada')
  })
})

describe('open announcement', () => {
  it('gives the first departure first and the framing words after it, in every arrival form', () => {
    expect(et.stop.openedFirst(row(min(3), min(17)))).toBe('Buss 21 suunas Landi, väljub 3 minuti pärast.')
    expect(et.stop.openedFirst(row(now, null))).toBe('Buss 21 suunas Landi, väljub kohe.')
    expect(et.stop.openedFirst(row(clock('18:40'), null))).toBe('Buss 21 suunas Landi, väljub kell 18:40.')
    expect(et.stop.openedFirst(row(min(3, true), min(17, true)))).toBe(
      'Buss 21 suunas Landi, väljub graafiku järgi 3 minuti pärast.',
    )
    expect(et.stop.openedFirst(row(min(5), null, { mode: 'ferry', line: '99', destination: 'Pirita' }))).toBe(
      'Liin 99 suunas Pirita, väljub 5 minuti pärast.',
    )
    expect(et.stop.openedEmpty).toBe('Lähiajal väljumisi ei ole.')
  })
})

describe('refresh announcements', () => {
  it('is the open sentence followed by "Uuendatud."', () => {
    expect(et.stop.refreshedFirst(row(min(3), min(17)))).toBe('Buss 21 suunas Landi, väljub 3 minuti pärast. Uuendatud.')
    expect(et.stop.refreshedFirst(row(now, null, { mode: 'tram', line: 'T4', destination: 'Lennujaam' }))).toBe(
      'Tramm T4 suunas Lennujaam, väljub kohe. Uuendatud.',
    )
    expect(et.stop.refreshedEmpty).toBe('Lähiajal väljumisi ei ole. Uuendatud.')
  })
  it('has fixed sentences for offline and failure, with one verb for refresh', () => {
    expect(et.stop.refresh).toBe('Uuenda')
    expect(et.stop.refreshOffline).toBe('Oled võrguühenduseta. Väljumisi ei saa praegu uuendada.')
    expect(et.stop.departuresUpdateFailed).toBe('Uuendamine ebaõnnestus. Näitan viimati saadud andmeid.')
    expect(et.stop.departuresUpdateFailedNoData).toBe(
      'Uuendamine ebaõnnestus. Reaalajas väljumised pole praegu saadaval.',
    )
  })
  it('says what happens next when there is no data', () => {
    expect(et.stop.unavailable).toBe('Reaalajas väljumised pole praegu saadaval. Proovin automaatselt uuesti.')
    expect(et.stop.offline).toBe('Oled võrguühenduseta. Väljumised ilmuvad, kui ühendus taastub.')
  })
})

const lines = (pairs: [string, string][]): StopLine[] => pairs.map(([name, mode]) => ({ name, mode }))

describe('stop link line wording', () => {
  it('groups lines by mode with singular and plural mode words', () => {
    const groups = groupLinesByMode(lines([['67', 'bus'], ['T3', 'tram'], ['5', 'bus'], ['T1', 'tram'], ['T2', 'tram']]))
    expect(et.stopLink.lines(groups, false)).toBe('trammid T1, T2, T3, bussid 5, 67')
    expect(et.stopLink.lines(groups, true)).toBe('trammid T1, T2, T3, bussid 5, 67 ja veel')
  })
  it('uses the singular for one line of a mode', () => {
    expect(et.stopLink.lines(groupLinesByMode(lines([['T4', 'tram']])), false)).toBe('tramm T4')
    expect(et.stopLink.lines(groupLinesByMode(lines([['1', 'trol'], ['3', 'trol']])), false)).toBe('trollid 1, 3')
    expect(et.stopLink.lines(groupLinesByMode(lines([['72', 'trol'], ['5', 'bus']])), false)).toBe('troll 72, buss 5')
  })
  it('says "liin" or "liinid" for an unknown mode', () => {
    expect(et.stopLink.lines(groupLinesByMode(lines([['9', 'other']])), false)).toBe('liin 9')
    expect(et.stopLink.lines(groupLinesByMode(lines([['9', 'other'], ['10', 'other']])), false)).toBe('liinid 9, 10')
  })
  it('is empty without lines', () => {
    expect(et.stopLink.lines([], true)).toBe('')
  })
  it('writes directions after "suunas", with "ja teised" when they were cut', () => {
    expect(et.stopLink.directions(['Kopli', 'Ülemiste'])).toBe('suunas Kopli, Ülemiste')
    expect(et.stopLink.directions(['Väike-Õismäe', 'Pelguranna', 'Landi'], true)).toBe(
      'suunas Väike-Õismäe, Pelguranna, Landi ja teised',
    )
    expect(et.stopLink.directions([])).toBe('')
    expect(et.stopLink.directions([], true)).toBe('')
  })
})

describe('stop page identity and title', () => {
  it('uses the directions first, then the lines, then nothing', () => {
    const groups = groupLinesByMode(lines([['5', 'bus'], ['18', 'bus']]))
    expect(et.stop.identity(['Kadriorg', 'Tondi'], false, groups, false)).toBe('Suunas Kadriorg, Tondi.')
    expect(et.stop.identity(['Väike-Õismäe', 'Pelguranna', 'Landi'], true, groups, false)).toBe(
      'Suunas Väike-Õismäe, Pelguranna, Landi ja teised.',
    )
    expect(et.stop.identity([], false, groups, false)).toBe('Bussid 5, 18.')
    expect(et.stop.identity([], false, groups, true)).toBe('Bussid 5, 18 ja veel.')
    expect(et.stop.identity([], false, [], false)).toBeNull()
  })
  it('adds the lines after the directions when another platform shares name and directions', () => {
    const groups = groupLinesByMode(lines([['41', 'bus'], ['21', 'bus']]))
    expect(et.stop.identity(['Viru keskus', 'Balti jaam'], false, groups, false, true)).toBe(
      'Suunas Viru keskus, Balti jaam. Bussid 21, 41.',
    )
    // Nothing to add when the stop has no lines.
    expect(et.stop.identity(['Kopli'], false, [], false, true)).toBe('Suunas Kopli.')
  })
  it('puts the first two directions in the title', () => {
    expect(et.stop.documentTitle('Vabaduse väljak', ['Väike-Õismäe', 'Pelguranna', 'Landi'])).toBe(
      'Vabaduse väljak, suunas Väike-Õismäe, Pelguranna – Tallinna väljumised',
    )
    expect(et.stop.documentTitle('Lennujaam', ['Kadriorg'])).toBe('Lennujaam, suunas Kadriorg – Tallinna väljumised')
    expect(et.stop.documentTitle('Vabaduse väljak', [])).toBe('Vabaduse väljak – Tallinna väljumised')
  })
})

describe('nearby and search counts', () => {
  it('gives the count first and "leitud" after it, singular and plural', () => {
    expect(et.nearby.locationReady(1)).toBe('1 lähedal asuv peatus leitud.')
    expect(et.nearby.locationReady(8)).toBe('8 lähedal asuvat peatust leitud.')
    expect(et.nearby.locationReady(0)).toBe('Sinu lähedal peatusi ei leitud. Otsi peatust või vali oluline koht.')
  })
  it('keeps the plural for every count above one, including those ending in one, as Estonian does', () => {
    // The list has no upper limit within 300 metres, so counts such as 21 and 33 occur in the city centre.
    for (const n of [2, 11, 12, 21, 28, 33, 101]) {
      expect(et.nearby.locationReady(n)).toBe(`${n} lähedal asuvat peatust leitud.`)
    }
    expect(et.nearby.locationReady(21, true)).toBe('21 lähedal asuvat peatust leitud. Asukoht on ligikaudne.')
  })
  it('adds the approximate sentence after the count', () => {
    expect(et.nearby.locationReady(8, true)).toBe('8 lähedal asuvat peatust leitud. Asukoht on ligikaudne.')
    expect(et.nearby.locationReady(1, true)).toBe('1 lähedal asuv peatus leitud. Asukoht on ligikaudne.')
  })
  it('makes the results heading the count', () => {
    expect(et.nearby.searchHeading(12, false)).toBe('12 peatust leitud')
    expect(et.nearby.searchHeading(1, false)).toBe('1 peatus leitud')
    expect(et.nearby.searchHeading(20, true)).toBe('Üle 20 peatuse leitud')
    expect(et.nearby.searchHeading(0, false)).toBe('Selle nimega peatust ei leitud')
    expect(et.nearby.searchTruncated(20)).toBe('Näitan esimesed 20 peatust. Täpsusta otsingut.')
  })
  it('announces search counts with the heading words and a full stop', () => {
    expect(et.nearby.searchCount(1, false)).toBe('1 peatus leitud.')
    expect(et.nearby.searchCount(12, false)).toBe('12 peatust leitud.')
    expect(et.nearby.searchCount(0, false)).toBe('Selle nimega peatust ei leitud.')
    expect(et.nearby.searchCount(20, true)).toBe('Üle 20 peatuse leitud, näitan esimesed 20 peatust.')
  })
})

describe('location texts', () => {
  it('names no menu path and differs between Safari, the Home Screen app and other browsers', () => {
    expect(et.nearby.locationDenied('ios-safari')).toBe(
      'Asukoha kasutamine on keelatud. Otsi peatust, vali oluline koht või luba asukoht Safari seadetes.',
    )
    expect(et.nearby.locationDenied('ios-home-screen')).toBe(
      'Asukoha kasutamine on keelatud. Otsi peatust, vali oluline koht või luba asukoht seadme seadetes.',
    )
    expect(et.nearby.locationDenied('browser')).toBe(
      'Asukoha kasutamine on keelatud. Otsi peatust, vali oluline koht või luba asukoht brauseri seadetes.',
    )
  })
  it('has its own text for unavailable, a timeout and a failed update, each ending with what to do', () => {
    expect(et.nearby.locationUnavailable).toBe('Asukohta ei õnnestunud määrata. Proovi uuesti, otsi peatust või vali oluline koht.')
    expect(et.nearby.locationTimeout).toBe(
      'Asukoha määramine võttis liiga kaua aega. Proovi uuesti, otsi peatust või vali oluline koht.',
    )
    expect(et.nearby.locationUpdateFailed).toBe(
      'Asukohta ei õnnestunud uuendada. Lähimad peatused on eelmise asukoha järgi.',
    )
  })
})

describe('spoken strings carry no symbols', () => {
  it('has no middle dots, slashes or colons outside clock times', () => {
    const spoken = [
      et.stop.rowSpoken(row(min(3), min(17))),
      et.stop.refreshedFirst(row(min(3), null)),
      et.nearby.searchCount(12, false),
      et.nearby.locationDenied('ios-home-screen'),
      et.stop.identity(['Kadriorg'], false, [], false) ?? '',
      et.stop.openedFirst(row(min(3), null)),
      et.nearby.searchCount(20, true),
      et.version({ year: 2026, month: 12, day: 12 }),
      et.footer({ year: 2026, month: 12, day: 12 }),
      et.nearby.showNearby,
      et.stopLink.lines(groupLinesByMode(lines([['T4', 'tram']])), true),
    ]
    for (const s of spoken) expect(s, s).not.toMatch(SYMBOLS)
  })
})

describe('no ellipsis in any string that can be spoken', () => {
  it('has no ellipsis character anywhere in the module', () => {
    const texts: string[] = []
    const walk = (v: unknown) => {
      if (typeof v === 'string') texts.push(v)
      else if (v && typeof v === 'object') Object.values(v).forEach(walk)
    }
    walk(et)
    expect(texts.length).toBeGreaterThan(30)
    for (const s of texts) expect(s, s).not.toContain('…')
    expect(et.loading).toBe('Laen')
    expect(et.nearby.requesting).toBe('Määran asukohta')
    expect(et.stop.loadingDepartures).toBe('Laen väljumisi.')
    expect(et.nearby.loadingStops).toBe('Laen lähimaid peatuseid.')
  })
})

describe('stop list and placeholder texts', () => {
  it('says the list failed and offers a real retry, with no reload instruction', () => {
    expect(et.nearby.stopsLoadFailed).toBe('Peatuste nimekirja ei õnnestunud laadida.')
    expect(et.nearby.retryStops).toBe('Proovi uuesti')
    expect(et.nearby.stopsLoaded).toBe('Peatuste nimekiri laaditud.')
    expect(et.stop.unknownStop).toBe('Sellist peatust ei leitud. Otsi peatust nime järgi.')
  })
})

describe('build date', () => {
  it('writes the date out in Estonian without leading zeros', () => {
    expect(et.version({ year: 2026, month: 12, day: 12 })).toBe('Versioon 12. detsember 2026')
    expect(et.version({ year: 2027, month: 1, day: 5 })).toBe('Versioon 5. jaanuar 2027')
    expect(et.version({ year: 2027, month: 3, day: 1 })).toBe('Versioon 1. märts 2027')
  })
  it('puts the app name first in the footer, since there is no banner before the heading', () => {
    expect(et.footer({ year: 2026, month: 12, day: 12 })).toBe('Tallinna väljumised. Versioon 12. detsember 2026')
    expect(et.footer(null)).toBe('Tallinna väljumised.')
  })
})

describe('first screen wording', () => {
  it('names the location button by what it shows, with no explanation paragraph before it', () => {
    expect(et.nearby.showNearby).toBe('Näita minule lähimaid peatuseid')
    expect(et.nearby).not.toHaveProperty('locationExplanation')
  })
  it('names the search disclosure by the task and the field by what to type', () => {
    expect(et.nearby.searchToggle).toBe('Otsi peatust')
    expect(et.nearby.searchLabel).toBe('Peatuse nimi')
  })
  it('ends a cut line list with "ja veel" and cut directions with "ja teised"', () => {
    const groups = groupLinesByMode(lines([['5', 'bus'], ['18', 'bus']]))
    expect(et.stopLink.lines(groups, true)).toBe('bussid 5, 18 ja veel')
    expect(et.stop.identity(['Viru keskus', 'Balti jaam', 'Kopli'], true, groups, true, true)).toBe(
      'Suunas Viru keskus, Balti jaam, Kopli ja teised. Bussid 5, 18 ja veel.',
    )
  })
})
