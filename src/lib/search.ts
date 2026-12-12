import { haversineMetres, type LatLon } from './geo'
import type { Stop } from './stops'

const DIACRITIC_MARKS = /[̀-ͯ]/g
const HAS_DIACRITIC_MARK = /[̀-ͯ]/
/** Punctuation and symbols: full stops from dictation, the hyphen VoiceOver does not speak, quotes. */
const PUNCTUATION = /[\p{P}\p{S}]/gu

/**
 * Lower case, punctuation read as a space, runs of spaces collapsed, trimmed.
 * "J.Vilmsi" and "J. Vilmsi" both become "j vilmsi"; "Väike-Õismäe" and
 * "Väike Õismäe" both become "väike õismäe". With `stripDiacritics` the
 * accents go as well: "väike oismae" → "vaike oismae".
 */
export function normalise(s: string, stripDiacritics = false): string {
  const folded = s.normalize('NFC').toLowerCase().replace(PUNCTUATION, ' ').replace(/\s+/g, ' ').trim()
  return stripDiacritics ? baseLetters(folded).join('') : folded
}

/** True when the text contains accented letters (ä, õ, š, …). */
export function hasDiacritics(s: string): boolean {
  return HAS_DIACRITIC_MARK.test(s.normalize('NFD'))
}

/** Each character without its accent, one output character per input character so positions line up. */
function baseLetters(s: string): string[] {
  return Array.from(s, (c) => c.normalize('NFD').replace(DIACRITIC_MARKS, '').charAt(0) || c)
}

export const SEARCH_LIMIT = 20

/**
 * How long typing must pause before the result count is announced. Jakob
 * agreed to about 800 ms on 29 October 2026; to be tuned after the device
 * session.
 */
export const SEARCH_ANNOUNCE_DELAY_MS = 800

/**
 * The count is announced automatically only from this many characters of
 * trimmed query (decision D5, 12 December 2026): one or two letters always
 * match more than twenty stops and the count would talk over the letter
 * echo. Enter or the Search key announces it at any length.
 */
export const SEARCH_ANNOUNCE_MIN_CHARS = 3

/** True when the query is long enough for the count to be announced while typing. */
export function announcesCountWhileTyping(query: string): boolean {
  return Array.from(query.trim().normalize('NFC')).length >= SEARCH_ANNOUNCE_MIN_CHARS
}

export interface SearchResult {
  stops: Stop[]
  /** True when more matches exist than were returned. */
  truncated: boolean
}

interface Prepared {
  chars: string[]
  base: string[]
}

function prepare(s: string): Prepared {
  const chars = Array.from(normalise(s))
  return { chars, base: baseLetters(chars.join('')) }
}

/**
 * Letter by letter: a query letter with an accent must be that very letter;
 * a plain query letter matches the plain letter and any accented form of it.
 * So "väike-oismae" finds "Väike-Õismäe", "oismae" finds it too, but "õis"
 * never finds a name with a plain "ois".
 */
function matchesAt(name: Prepared, query: Prepared, at: number): boolean {
  for (let i = 0; i < query.chars.length; i++) {
    const q = query.chars[i]
    const n = name.chars[at + i]
    if (n === undefined) return false
    if (q === n) continue
    if (q === query.base[i] && q === name.base[at + i]) continue
    return false
  }
  return true
}

/** 0 whole-name prefix, 1 word prefix, 2 anywhere, or null for no match. */
function rankOf(name: Prepared, query: Prepared): number | null {
  let best: number | null = null
  const last = name.chars.length - query.chars.length
  for (let at = 0; at <= last; at++) {
    if (!matchesAt(name, query, at)) continue
    const rank = at === 0 ? 0 : name.chars[at - 1] === ' ' ? 1 : 2
    if (best === null || rank < best) best = rank
    if (best === 0) break
  }
  return best
}

/**
 * Order of stops with the very same name (decision D8): nearest first when a
 * position is known, otherwise by their directions in Estonian alphabetical
 * order, so twelve "Vabaduse väljak" platforms come in a predictable order.
 */
function compareSameName(a: Stop, b: Stop, origin: LatLon | null): number {
  if (origin) return haversineMetres(origin, a) - haversineMetres(origin, b)
  return a.directions.join(', ').localeCompare(b.directions.join(', '), 'et')
}

/**
 * Ranks stops by how well their name matches the query: whole-name prefix
 * first, then word prefix, then substring. Ties keep alphabetical order,
 * ignoring accents unless the query has them. Stops with the same name are
 * ordered by `compareSameName`; ranking between different names does not
 * depend on the position.
 *
 * Punctuation is ignored and hyphens count as spaces, so "Tallinn Väike",
 * "Tondi." (dictation adds the full stop) and "J. Vilmsi" all find their
 * stops. Accents are compared letter by letter (see `matchesAt`): typing
 * them on a phone is tedious, yet once typed they carry meaning.
 */
export function searchStops(
  stops: readonly Stop[],
  query: string,
  limit = SEARCH_LIMIT,
  origin: LatLon | null = null,
): SearchResult {
  const q = prepare(query)
  if (q.chars.length === 0) return { stops: [], truncated: false }
  const sortPlain = !hasDiacritics(query)
  const scored: { stop: Stop; rank: number; key: string }[] = []
  for (const stop of stops) {
    const name = prepare(stop.name)
    const rank = rankOf(name, q)
    if (rank === null) continue
    scored.push({ stop, rank, key: sortPlain ? name.base.join('') : name.chars.join('') })
  }
  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.key.localeCompare(b.key, 'et') ||
      (a.stop.name === b.stop.name ? compareSameName(a.stop, b.stop, origin) : 0),
  )
  return { stops: scored.slice(0, limit).map((s) => s.stop), truncated: scored.length > limit }
}
