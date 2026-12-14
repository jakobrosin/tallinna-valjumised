import type { StopLine } from './stops'

/** Mode order in a stop link: trams, trolleybuses, buses, trains, then anything else. */
export const MODE_ORDER: readonly string[] = ['tram', 'trol', 'bus', 'train']

export interface LineGroup {
  /** Mode code as stored on the line ("tram", "trol", "bus", "train" or another code). */
  mode: string
  /** Line names in natural order: "2" before "10", "24" before "24A", "T2" before "T10". No duplicates. */
  lines: string[]
}

/**
 * Groups a stop's lines by mode for reading out, for example trams T1, T2, T3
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

/** Letters before the number (the tram "T"), the number, then any suffix. */
const LINE_NAME = /^(\D*)(\d+)(.*)$/

/**
 * Natural order for line names. Names with a number come first: those with
 * nothing before the number ("2", "24A"), then those with a letter prefix
 * grouped by it ("T2", "T10"); within a prefix by the number ("2" < "10",
 * "T2" < "T10"), then a name with no suffix before one with a suffix
 * ("24" < "24A" < "24B"). Names with no digit at all come last.
 */
export function compareLineNames(a: string, b: string): number {
  const ma = LINE_NAME.exec(a)
  const mb = LINE_NAME.exec(b)
  if (ma && mb) {
    // Case is ignored, so a feed that sent "t4" would still sort beside "T4".
    const prefix = compareText(ma[1].toUpperCase(), mb[1].toUpperCase())
    if (prefix !== 0) return prefix
    const diff = Number(ma[2]) - Number(mb[2])
    if (diff !== 0) return diff
    return compareText(ma[3], mb[3]) || compareText(a, b)
  }
  if (ma) return -1
  if (mb) return 1
  return compareText(a, b)
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
