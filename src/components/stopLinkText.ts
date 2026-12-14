import { t } from '../i18n'
import { roundDistance } from '../lib/distance'
import { groupLinesByMode } from '../lib/lineGroups'
import type { Stop } from '../lib/stops'

/** The parts joined with commas, empty parts left out. */
function linkLabel(name: string, directions: string, distance: string, lines: string): string {
  return [name, directions, distance, lines].filter((part) => part !== '').join(t.stopLink.separator)
}

/**
 * The parts of a stop link's text and the whole sentence. The place page's
 * stop headings use the same text, so a stop reads the same everywhere.
 */
export function stopLinkText(
  stop: Stop,
  distanceMetres?: number,
  approximate = false,
): { directions: string; distance: string; lines: string; label: string } {
  const directions = t.stopLink.directions(stop.directions, stop.moreDirections)
  const distance = distanceMetres === undefined ? '' : t.stopLink.distance(roundDistance(distanceMetres, approximate))
  const lines = t.stopLink.lines(groupLinesByMode(stop.lines), stop.moreLines)
  return { directions, distance, lines, label: linkLabel(stop.name, directions, distance, lines) }
}

