import type { StopLine } from './stops'

/** Mode order in a stop link: trams, trolleybuses, buses, trains, then anything else. */
export const MODE_ORDER: readonly string[] = ['tram', 'trol', 'bus', 'train']

export interface LineGroup {
  /** Mode code as stored on the line ("tram", "trol", "bus", "train" or another code). */
  mode: string
  /** Line names in natural order: "2" before "10", "24" before "24A". No duplicates. */
  lines: string[]
}

/**
 * Groups a stop's lines by mode for reading out, for example trams 1, 2, 3
 * then buses 5, 67. Groups follow MODE_ORDER; unknown modes come last in
 * alphabetical order of their code. Wording is left to the i18n layer.
 */
export function groupLinesByMode(lines: readonly StopLine[]): LineGroup[] {
  const byMode = new Map<string, Set<string>>()
  for (const { name, mode } of lines) {
    let set = byMode.get(mode)
    if (!set) {
      set = new Set()
      byMode.set(mode, set)
    }
    set.add(name)
  }
  return [...byMode.entries()]
    .sort(([a], [b]) => modeRank(a) - modeRank(b) || (a < b ? -1 : a > b ? 1 : 0))
    .map(([mode, names]) => ({ mode, lines: [...names].sort(compareLineNames) }))
}

function modeRank(mode: string): number {
  const i = MODE_ORDER.indexOf(mode)
  return i === -1 ? MODE_ORDER.length : i
}

const LEADING_NUMBER = /^(\d+)(.*)$/

/**
 * Natural order for line names: by the leading number first ("2" < "10"),
 * then a name with no suffix before one with a suffix ("24" < "24A" < "24B"),
 * and names without a leading number after all numbered ones.
 */
export function compareLineNames(a: string, b: string): number {
  const ma = LEADING_NUMBER.exec(a)
  const mb = LEADING_NUMBER.exec(b)
  if (ma && mb) {
    const diff = Number(ma[1]) - Number(mb[1])
    if (diff !== 0) return diff
    return compareText(ma[2], mb[2]) || compareText(a, b)
  }
  if (ma) return -1
  if (mb) return 1
  return compareText(a, b)
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
