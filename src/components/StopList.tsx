import type { MouseEvent } from 'react'
import { stopPath } from '../app/router'
import { t } from '../i18n'
import type { Stop } from '../lib/stops'
import { stopLinkText } from './stopLinkText'

export interface StopListItem {
  stop: Stop
  distanceMetres?: number
}

/** Which list a link sits in, so Back can return focus to the very copy that was activated; 'place' is a place page's stop heading. */
export type StopListName = 'nearby' | 'search' | 'place'

interface Props {
  items: StopListItem[]
  onSelect: (stop: Stop, list: StopListName) => void
  labelledBy: string
  list: StopListName
  /** Distances are rounded to 100 metres and start with "umbes". */
  approximate?: boolean
}

/**
 * Each stop is one link in the order name, directions, distance, lines:
 * "Hobujaama, suunas Kopli, Ülemiste, 240 meetrit,
 * trammid T1, T2, T3". The link's aria-label is that sentence. The
 * visible parts sit on three lines inside one wrapper hidden from assistive
 * technology, so whatever WebKit or NVDA's browse mode does with
 * block-level children, the link is one element with one name. Label in
 * Name holds: the label is the visible parts in visible order, joined with
 * commas. The link's own box covers the whole row, so touch exploration
 * finds it anywhere on the row.
 */
export function StopList({ items, onSelect, labelledBy, list, approximate = false }: Props) {
  return (
    // role="list" because WebKit drops list semantics from lists without bullets.
    <ul className="stop-list" role="list" aria-labelledby={labelledBy}>
      {items.map(({ stop, distanceMetres }) => {
        const { directions, distance, lines, label } = stopLinkText(stop, distanceMetres, approximate)
        return (
          <li key={stop.id}>
            <a
              className="stop-link"
              href={stopPath(stop.id)}
              aria-label={label}
              data-stop-id={stop.id}
              data-list={list}
              onClick={(e: MouseEvent<HTMLAnchorElement>) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
                e.preventDefault()
                onSelect(stop, list)
              }}
            >
              <span className="stop-link-parts" aria-hidden="true">
                <span className="stop-name">{stop.name}</span>
                {(directions || distance) && (
                  <span className="stop-detail">
                    {directions}
                    {directions && distance && t.stopLink.separator}
                    {distance && <span className="stop-distance">{distance}</span>}
                  </span>
                )}
                {lines && <span className="stop-lines">{lines}</span>}
              </span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}
