/**
 * Estonian user-interface text. Every user-facing string lives here so a
 * second language can be added as a sibling module without touching views.
 *
 * Spoken text uses full stops and commas only, never symbols, no ellipsis
 * and no abbreviations; "min" appears only in visible text that is hidden
 * from assistive technology.
 *
 * Word order: an announcement or a data sentence
 * gives the important information first and the framing words after it.
 * "Buss 21 suunas Landi, väljub 3 minuti pärast", not "Esimesena
 * buss 21 …"; "12 peatust leitud", not "Leidsin 12 peatust". A state word
 * that changes how the rest must be read ("Aegunud.", "Reaalajas.") still
 * leads.
 */
import type { CalendarDate } from '../lib/buildDate'
import type { ArrivalView, DepartureRow } from '../lib/departures'
import type { RoundedDistance } from '../lib/distance'
import type { LineGroup } from '../lib/lineGroups'
import type { PlaceSlug } from '../lib/places'
import { MONTHS } from './months'

interface PlaceWords {
  name: string
  elative: string
  homeScreenName: string
}

interface ModeWords {
  /** Start of a departure sentence. */
  capital: string
  /** Mid-sentence, one line. */
  singular: string
  /** Mid-sentence, several lines of this mode. */
  plural: string
}

const modes: Record<string, ModeWords> = {
  bus: { capital: 'Buss', singular: 'buss', plural: 'bussid' },
  trol: { capital: 'Troll', singular: 'troll', plural: 'trollid' },
  tram: { capital: 'Tramm', singular: 'tramm', plural: 'trammid' },
  train: { capital: 'Rong', singular: 'rong', plural: 'rongid' },
  nightbus: { capital: 'Öine buss', singular: 'öine buss', plural: 'öised bussid' },
  regionalbus: { capital: 'Maakonnabuss', singular: 'maakonnabuss', plural: 'maakonnabussid' },
  'bus-on-demand': { capital: 'Tellimusbuss', singular: 'tellimusbuss', plural: 'tellimusbussid' },
}

/** Generic words for a transport mode the app does not know, never the raw code. */
const UNKNOWN_MODE: ModeWords = { capital: 'Liin', singular: 'liin', plural: 'liinid' }

function modeWords(mode: string): ModeWords {
  return modes[mode.toLowerCase()] ?? UNKNOWN_MODE
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function minutesWord(n: number): string {
  return n === 1 ? 'minut' : 'minutit'
}

function updatedAgo(seconds: number): string {
  if (seconds < 60) return 'Uuendatud just praegu.'
  const m = Math.floor(seconds / 60)
  return `Uuendatud ${m} ${minutesWord(m)} tagasi.`
}

/**
 * "trammid T1, T2, T3, bussid 5, 67 ja veel"; empty when there are no lines.
 * A cut line list ends with "ja veel"; cut
 * directions keep "ja teised".
 */
function linesText(groups: readonly LineGroup[], more: boolean): string {
  if (groups.length === 0) return ''
  const parts = groups.map((g) => {
    const w = modeWords(g.mode)
    return `${g.lines.length === 1 ? w.singular : w.plural} ${g.lines.join(', ')}`
  })
  return `${parts.join(', ')}${more ? ' ja veel' : ''}`
}

/**
 * "suunas Kopli, Ülemiste"; "ja teised" ends it when the stored list was cut:
 * "suunas Väike-Õismäe, Pelguranna, Landi ja teised". Empty
 * when there are none.
 */
function directionsText(directions: readonly string[], more = false): string {
  if (directions.length === 0) return ''
  return `suunas ${directions.join(', ')}${more ? ' ja teised' : ''}`
}

/** The first departure for the open and Refresh announcements: "Buss 21 suunas Landi, väljub 3 minuti pärast." */
function firstDeparture(row: DepartureRow): string {
  return `${modeWords(row.mode).capital} ${row.line} suunas ${row.destination}, väljub ${arrivalSpoken(row.next)}.`
}

/**
 * Spoken arrival while live: "kohe", "3 minuti pärast", "kell 18:40", with
 * "graafiku järgi" for schedule-only. The qualifier is said once per row:
 * when the first arrival already carried it, the following one omits it
 * ("graafiku järgi 3 minuti pärast, seejärel 17 minuti pärast").
 */
function arrivalSpoken(a: ArrivalView, alreadySaid = false): string {
  const core = a.kind === 'now' ? 'kohe' : a.kind === 'minutes' ? `${a.minutes} minuti pärast` : `kell ${a.hhmm}`
  return a.scheduled && !alreadySaid ? `graafiku järgi ${core}` : core
}

/**
 * A visible live arrival split into the parts the row draws in different
 * sizes: "graafiku järgi" (`qualifier`), "kell"
 * (`prefix`), the figure "3", "kohe" or "18:40", and "min" (`unit`). Joined
 * with single spaces the parts are exactly the visible text, so the split
 * adds and removes no word. Hidden from assistive technology like the rest
 * of the row's visible block.
 */
export interface VisibleTimeParts {
  qualifier: string | null
  prefix: string | null
  figure: string
  unit: string | null
}

function arrivalVisibleParts(a: ArrivalView, alreadySaid = false): VisibleTimeParts {
  const qualifier = a.scheduled && !alreadySaid ? 'graafiku järgi' : null
  if (a.kind === 'now') return { qualifier, prefix: null, figure: 'kohe', unit: null }
  if (a.kind === 'minutes') return { qualifier, prefix: null, figure: String(a.minutes), unit: 'min' }
  return { qualifier, prefix: 'kell', figure: a.hhmm, unit: null }
}

/** The parts joined as one text: "graafiku järgi 3 min". */
function joinTimeParts(p: VisibleTimeParts): string {
  return [p.qualifier, p.prefix, p.figure, p.unit].filter((part) => part !== null).join(' ')
}

/** Visible arrival while live: "kohe", "3 min", "kell 18:40", "graafiku järgi 3 min"; same once-per-row rule. */
function arrivalVisible(a: ArrivalView, alreadySaid = false): string {
  return joinTimeParts(arrivalVisibleParts(a, alreadySaid))
}

/** Stale arrival: the first says whose plan the time was; a schedule-only one keeps "graafiku järgi". */
function staleFirst(a: ArrivalView): string {
  const hhmm = a.kind === 'clock' ? a.hhmm : ''
  return `${a.scheduled ? 'graafiku järgi' : 'plaani järgi'} kell ${hhmm}`
}
function staleFollowing(a: ArrivalView, alreadySaid: boolean): string {
  const hhmm = a.kind === 'clock' ? a.hhmm : ''
  return a.scheduled && !alreadySaid ? `graafiku järgi kell ${hhmm}` : `kell ${hhmm}`
}

const APP_NAME = 'Tallinna väljumised'

/**
 * "240 meetrit", "1,4 kilomeetrit", "umbes 200 meetrit".
 * The rounding never gives fewer than 10 metres or a whole "1" without a
 * decimal, so the partitive singular after the number is right for every
 * value the function can receive, "1,0 kilomeetrit" included.
 */
function distanceText(d: RoundedDistance): string {
  const core = d.unit === 'metres' ? `${d.value} meetrit` : `${Math.floor(d.tenths / 10)},${d.tenths % 10} kilomeetrit`
  return d.approximate ? `umbes ${core}` : core
}

/** "Versioon 12. detsember 2026": the day without a leading zero and with its ordinal full stop. */
function versionText(date: CalendarDate): string {
  return `Versioon ${date.day}. ${MONTHS[date.month - 1]} ${date.year}`
}

/** "1 peatus", "7 peatust": the partitive after a number, which a synthesiser reads correctly from digits. */
function stopCount(n: number): string {
  return n === 1 ? '1 peatus' : `${n} peatust`
}

const NO_LATER = 'hilisemat väljumist pole teada'
const STALE_WORD = 'Aegunud.'

export const et = {
  lang: 'et',
  appName: APP_NAME,
  back: 'Tagasi',
  /** index.html holds a static copy of this word for the moment before the app has started; change both together. */
  loading: 'Laen',
  /** The build date: "Versioon 12. detsember 2026", no leading zero. */
  version: versionText,
  /**
   * The footer at the end of every screen: the app name first, then the
   * build date, "Tallinna väljumised. Versioon 12. detsember 2026". There is
   * no banner before the heading, so the name is here. Without a build date, the name alone with its full stop.
   */
  footer: (date: CalendarDate | null) =>
    date ? `${APP_NAME}. ${versionText(date)}` : `${APP_NAME}.`,

  /**
   * The user manual. The page's text itself comes
   * from README.md between its markers (src/lib/manual.ts); only the heading,
   * the title and the footer link live here. The README's own "##" heading
   * must say the same as `title` (src/lib/manual.test.ts checks it).
   */
  manual: {
    /** The level-one heading of the manual page. */
    title: 'Kasutusjuhend',
    documentTitle: `Kasutusjuhend – ${APP_NAME}`,
    /** The link in the footer of every other screen, before the app name and version. */
    footerLink: 'Kasutusjuhend',
  },

  /**
   * The changelog, „Muudatuste logi“, shown on the
   * manual page after the manual. The releases themselves come from
   * CHANGELOG.md (src/lib/changelog.ts); only the page's own words live here.
   */
  changelog: {
    /** The link directly after the manual's level-one heading; it moves focus to `title`. */
    jumpLink: 'Liigu muudatuste logi juurde',
    /** The level-two heading after the manual. The file's own "#" title must say the same. */
    title: 'Muudatuste logi',
    /**
     * The paragraph after the tenth release when the file has more:
     * "Vanemad muudatused on kirjas muudatuste logi täisversioonis GitHubis."
     * The middle part is the link, so its text names where it leads.
     */
    older: {
      before: 'Vanemad muudatused on kirjas ',
      link: 'muudatuste logi täisversioonis GitHubis',
      after: '.',
    },
  },

  /**
   * Month names for written-out dates ("12. detsember 2026"), shared with the
   * changelog's release headings; the list itself is in ./months.ts.
   */
  months: MONTHS,

  nearby: {
    title: 'Lähimad peatused',
    documentTitle: 'Lähimad peatused – Tallinna väljumised',
    /**
     * The location button before any location. No
     * explanation paragraph precedes it: a paragraph and a button
     * saying the same thing cost two swipes. The position still never leaves
     * the device.
     */
    showNearby: 'Näita minule lähimaid peatuseid',
    /**
     * Above the location button once a position is known:
     * where the app thinks the person is, with the nearest stop as the
     * landmark. "Lähim peatus Hobujaama, 60 meetrit." The name stays in the
     * provider's dictionary form, so the sentence never needs to inflect it;
     * the distance uses the stop link's words. Plain text, never announced.
     */
    nearestStop: (name: string, distance: RoundedDistance) => `Lähim peatus ${name}, ${distanceText(distance)}.`,
    updateLocation: 'Uuenda asukohta',
    requesting: 'Määran asukohta',
    /**
     * The disclosure button that shows and hides the search. It names
     * the task, so the field inside says what to
     * type instead of repeating it.
     */
    searchToggle: 'Otsi peatust',
    /** The search field's label, inside the disclosure. */
    searchLabel: 'Peatuse nimi',
    /**
     * The second disclosure button, after "Otsi peatust": it shows and hides
     * the list of named places, and its text also names that list.
     */
    placesToggle: 'Olulised kohad',
    searchHint: 'Sisesta osa peatuse nimest, näiteks „Vabaduse“ või „tee“.',
    /**
     * The results heading is the count: "12 peatust leitud",
     * "1 peatus leitud", "Üle 20 peatuse leitud", "Selle nimega peatust ei
     * leitud". It also names the result list.
     */
    searchHeading: (count: number, truncated: boolean) => {
      if (truncated) return `Üle ${count} peatuse leitud`
      if (count === 0) return 'Selle nimega peatust ei leitud'
      if (count === 1) return '1 peatus leitud'
      return `${count} peatust leitud`
    },
    /** After the heading when the results were cut. */
    /** The noun after the number keeps it a cardinal: "esimesed 20." would read as an ordinal. */
    searchTruncated: (shown: number) => `Näitan esimesed ${shown} peatust. Täpsusta otsingut.`,
    /**
     * Announced about 800 ms after typing pauses (from three characters), and
     * on Enter or the Search key: the heading's words with a full stop.
     */
    searchCount: (count: number, truncated: boolean) => {
      if (truncated) return `Üle ${count} peatuse leitud, näitan esimesed ${count} peatust.`
      if (count === 0) return 'Selle nimega peatust ei leitud.'
      if (count === 1) return '1 peatus leitud.'
      return `${count} peatust leitud.`
    },
    noNearbyStops: 'Sinu lähedal peatusi ei leitud. Otsi peatust või vali oluline koht.',
    /** While the position is known and the stop list is still on its way. The list has no heading, so the sentence says what is loading. */
    loadingStops: 'Laen lähimaid peatuseid.',
    /**
     * iOS has no Estonian system language, so no menu path is named; the
     * Home Screen app takes its permission from the device's settings
     * ("seadme seadetes" fits an iPhone and an iPad alike), Safari names
     * Safari, and every other browser, Chrome and Firefox on iOS included,
     * gets the neutral "browser settings".
     */
    locationDenied: (place: 'ios-safari' | 'ios-home-screen' | 'browser') =>
      place === 'ios-home-screen'
        ? 'Asukoha kasutamine on keelatud. Otsi peatust, vali oluline koht või luba asukoht seadme seadetes.'
        : place === 'ios-safari'
          ? 'Asukoha kasutamine on keelatud. Otsi peatust, vali oluline koht või luba asukoht Safari seadetes.'
          : 'Asukoha kasutamine on keelatud. Otsi peatust, vali oluline koht või luba asukoht brauseri seadetes.',
    locationUnavailable: 'Asukohta ei õnnestunud määrata. Proovi uuesti, otsi peatust või vali oluline koht.',
    locationTimeout: 'Asukoha määramine võttis liiga kaua aega. Proovi uuesti, otsi peatust või vali oluline koht.',
    locationUpdateFailed: 'Asukohta ei õnnestunud uuendada. Lähimad peatused on eelmise asukoha järgi.',
    locationReady: (count: number, approximate = false) => {
      const found =
        count === 0
          ? 'Sinu lähedal peatusi ei leitud. Otsi peatust või vali oluline koht.'
          : count === 1
            ? '1 lähedal asuv peatus leitud.'
            : `${count} lähedal asuvat peatust leitud.`
      return approximate ? `${found} Asukoht on ligikaudne.` : found
    },
    /** Followed by the "Proovi uuesti" button: the Home Screen app has no reload. */
    stopsLoadFailed: 'Peatuste nimekirja ei õnnestunud laadida.',
    retryStops: 'Proovi uuesti',
    /** "Proovi uuesti" succeeded on the first screen and no location is known yet. */
    stopsLoaded: 'Peatuste nimekiri laaditud.',
  },

  /**
   * The named places, keyed by slug (src/lib/places.ts): `name` is the
   * page's heading and title, `elative` follows "kaugused" in the identity
   * sentence ("kaugused bussijaamast"), and `homeScreenName` is short enough
   * that iOS does not cut it under an icon. Written by hand because the app
   * cannot inflect names.
   */
  places: {
    bussijaam: { name: 'Tallinna bussijaam', elative: 'bussijaamast', homeScreenName: 'Bussijaam' },
    'balti-jaam': { name: 'Balti jaam', elative: 'Balti jaamast', homeScreenName: 'Balti jaam' },
    'ulemiste-jaam': { name: 'Ülemiste jaam', elative: 'Ülemiste jaamast', homeScreenName: 'Ülemiste' },
    lennujaam: { name: 'Lennujaam', elative: 'lennujaamast', homeScreenName: 'Lennujaam' },
    'a-terminal': { name: 'Reisisadama A-terminal', elative: 'A-terminalist', homeScreenName: 'A-terminal' },
    'd-terminal': { name: 'Reisisadama D-terminal', elative: 'D-terminalist', homeScreenName: 'D-terminal' },
    'pimedate-liit': { name: 'Eesti Pimedate Liit', elative: 'Eesti Pimedate Liidust', homeScreenName: 'Pimedate Liit' },
    'pimedate-uhing': {
      name: 'Põhja-Eesti Pimedate Ühing',
      elative: 'Põhja-Eesti Pimedate Ühingust',
      homeScreenName: 'Pimedate Ühing',
    },
  } satisfies Record<PlaceSlug, PlaceWords>,

  /**
   * The place page. Its stop headings are the first screen's stop link text
   * (`stopLink`), its rows and status texts the stop page's (`stop`).
   */
  place: {
    /** "Tallinna bussijaam – Tallinna väljumised" */
    documentTitle: (name: string) => `${name} – ${APP_NAME}`,
    /**
     * The identity part of the line after the heading: how many stops, where
     * the distances are measured from, and that it is not the person's
     * position. "7 peatust, kaugused bussijaamast, mitte sinu asukohast."
     * and with one stop "1 peatus, kaugus lennujaamast, mitte sinu asukohast."
     */
    identity: (count: number, elative: string) =>
      count === 1
        ? `1 peatus, kaugus ${elative}, mitte sinu asukohast.`
        : `${count} peatust, kaugused ${elative}, mitte sinu asukohast.`,
    /** Announced once when the first departures arrive: "Väljumised laaditud, 7 peatust." */
    opened: (count: number) => `Väljumised laaditud, ${stopCount(count)}.`,
    /** The Refresh outcome: "Väljumised uuendatud, 7 peatust." */
    refreshed: (count: number) => `Väljumised uuendatud, ${stopCount(count)}.`,
    unknownTitle: `Kohta ei leitud – ${APP_NAME}`,
    /** The heading of an unknown place address; the places follow it as links. */
    unknownHeading: 'Sellist kohta ei leitud. Vali koht loendist.',
    /** Instead of the status line when no stop where one can board is near the place. */
    noStops: 'Selle koha lähedal peatusi ei leitud.',
    /**
     * Under a stop's heading when the feed's answer left that stop out. It
     * says nothing about the stop, so "Lähiajal väljumisi ei ole." would be
     * a false claim.
     */
    stopMissing: 'Selle peatuse väljumisi ei õnnestunud saada.',
  },

  /** The stop link: one text that is both visible and spoken, parts joined by commas. */
  stopLink: {
    /** Between the parts of the label, and between directions and distance in the visible text. */
    separator: ', ',
    directions: directionsText,
    lines: linesText,
    /** "240 meetrit", "umbes 200 meetrit"; see distanceText. Also used by nearby.nearestStop. */
    distance: distanceText,
  },

  stop: {
    /**
     * "Vabaduse väljak, suunas Väike-Õismäe, Pelguranna – Tallinna
     * väljumised", with the first two directions; 68 stops
     * would share a title with only one.
     */
    documentTitle: (stopName: string, directions: readonly string[] = []) =>
      directions.length > 0
        ? `${stopName}, suunas ${directions.slice(0, 2).join(', ')} – Tallinna väljumised`
        : `${stopName} – Tallinna väljumised`,
    /**
     * The identity part of the line after the heading, which says which
     * platform this is: the directions ("Suunas Kadriorg, Tondi." with "ja
     * teised" when cut), or else the lines with a capital, or nothing. With
     * `withLines`, because another platform has the same name and the same
     * directions, the lines follow the directions: "Suunas Viru keskus,
     * Balti jaam. Bussid 21, 41."
     */
    identity: (
      directions: readonly string[],
      moreDirections: boolean,
      groups: readonly LineGroup[],
      moreLines: boolean,
      withLines = false,
    ): string | null => {
      const lines = linesText(groups, moreLines)
      if (directions.length > 0) {
        const dirs = `${capitalise(directionsText(directions, moreDirections))}.`
        return withLines && lines ? `${dirs} ${capitalise(lines)}.` : dirs
      }
      return lines ? `${capitalise(lines)}.` : null
    },
    unknownStop: 'Sellist peatust ei leitud. Otsi peatust nime järgi.',
    unknownStopTitle: 'Peatust ei leitud – Tallinna väljumised',
    stopsFailedTitle: 'Viga – Tallinna väljumised',
    refresh: 'Uuenda',
    loadingDepartures: 'Laen väljumisi.',
    /** Status without data, and the announcement when the first load fails; the app does retry, after 15 seconds and then less often. */
    unavailable: 'Reaalajas väljumised pole praegu saadaval. Proovin automaatselt uuesti.',
    offline: 'Oled võrguühenduseta. Väljumised ilmuvad, kui ühendus taastub.',
    noDepartures: 'Lähiajal väljumisi ei ole.',
    allPassed: 'Viimati teada olnud väljumised on juba möödas.',
    /** Accessible name of the departure list; there is no heading over it. */
    departuresListName: 'Väljumised',
    /**
     * The status line. Under a minute it says "just now" and then counts
     * whole minutes, so assistive technology sees a change at most once a
     * minute; the clock time appears only once the data is stale, when the
     * exact moment matters. Full stops separate the parts so nothing is
     * read as a symbol.
     */
    statusLive: (secondsAgo: number) => `Reaalajas. ${updatedAgo(secondsAgo)}`,
    /**
     * One failed poll is not a state change, so the state word still leads.
     * "Viimane katse" rather than "Viimane uuendus": the update just reported
     * did succeed; the attempt after it failed.
     */
    statusLiveAfterFailure: (secondsAgo: number) =>
      `Reaalajas. ${updatedAgo(secondsAgo)} Viimane katse ebaõnnestus.`,
    statusStale: (hmm: string) => `Andmed on aegunud. Uuendatud kell ${hmm}.`,
    statusOfflineStale: (hmm: string) => `Oled võrguühenduseta. Andmed on aegunud. Uuendatud kell ${hmm}.`,
    /**
     * Announced once when automatic updates stop after 15 minutes without
     * interaction (60 on a phone or tablet); it names the one way back that
     * works for everyone, a screen-reader user included.
     */
    paused: 'Uuendamine on peatatud. Jätkamiseks vajuta Uuenda.',
    /**
     * The status part of the line while paused: the pause, then when the
     * shown data was last updated, then the way back. Without any data yet
     * it is the announced sentence alone.
     */
    statusPaused: (hmm: string | null) =>
      hmm === null
        ? 'Uuendamine on peatatud. Jätkamiseks vajuta Uuenda.'
        : `Uuendamine on peatatud. Uuendatud kell ${hmm}. Jätkamiseks vajuta Uuenda.`,
    /**
     * Announced once when the page's first departures arrive:
     * "Buss 21 suunas Landi, väljub 3 minuti pärast.", with the
     * row's arrival forms: "kohe", "kell 18:40", "graafiku järgi 3 minuti
     * pärast".
     */
    openedFirst: firstDeparture,
    openedEmpty: 'Lähiajal väljumisi ei ole.',
    /** Refresh outcome: the same sentence followed by "Uuendatud." */
    refreshedFirst: (row: DepartureRow) => `${firstDeparture(row)} Uuendatud.`,
    refreshedEmpty: 'Lähiajal väljumisi ei ole. Uuendatud.',
    refreshOffline: 'Oled võrguühenduseta. Väljumisi ei saa praegu uuendada.',
    departuresUpdateFailed: 'Uuendamine ebaõnnestus. Näitan viimati saadud andmeid.',
    departuresUpdateFailedNoData: 'Uuendamine ebaõnnestus. Reaalajas väljumised pole praegu saadaval.',
    liveRestored: 'Reaalajas andmed on taas saadaval.',
    liveLost: 'Reaalajas andmed pole enam saadaval.',
    modeName: (mode: string) => modeWords(mode).capital,
    /**
     * The sentence for one row, e.g. "Buss 21 suunas Landi, 3 minuti pärast, seejärel 17 minuti pärast."
     * or while stale "Aegunud. Buss 21 suunas Landi, plaani järgi kell 17:43, seejärel kell 17:57."
     */
    rowSpoken: (row: DepartureRow) => {
      const head = `${modeWords(row.mode).capital} ${row.line} suunas ${row.destination}`
      if (row.stale) {
        const after = row.following ? `seejärel ${staleFollowing(row.following, row.next.scheduled)}` : NO_LATER
        return `${STALE_WORD} ${head}, ${staleFirst(row.next)}, ${after}.`
      }
      const after = row.following ? `seejärel ${arrivalSpoken(row.following, row.next.scheduled)}` : NO_LATER
      return `${head}, ${arrivalSpoken(row.next)}, ${after}.`
    },
    /**
     * The visible times of a row in two texts: the next arrival and the rest.
     * While live, each also comes in parts so the row can draw the figure
     * large and the words around it smaller: `nextParts`,
     * and `afterParts` with its lead word "seejärel" (null when there is no
     * later departure). Stale rows have no parts; their text is one sentence.
     */
    rowVisibleTimes: (
      row: DepartureRow,
    ): {
      next: string
      after: string
      nextParts: VisibleTimeParts | null
      afterParts: { lead: string; time: VisibleTimeParts } | null
    } => {
      if (row.stale) {
        return {
          next: `${STALE_WORD} ${capitalise(staleFirst(row.next))},`,
          after: row.following ? `seejärel ${staleFollowing(row.following, row.next.scheduled)}` : NO_LATER,
          nextParts: null,
          afterParts: null,
        }
      }
      const following = row.following ? arrivalVisibleParts(row.following, row.next.scheduled) : null
      return {
        next: arrivalVisible(row.next),
        after: following ? `seejärel ${joinTimeParts(following)}` : NO_LATER,
        nextParts: arrivalVisibleParts(row.next),
        afterParts: following ? { lead: 'seejärel', time: following } : null,
      }
    },
  },
} as const

export type Strings = typeof et
