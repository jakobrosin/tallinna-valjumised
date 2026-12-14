import type { MouseEvent } from 'react'
import { placePath } from '../app/router'
import { t } from '../i18n'
import { PLACES, type Place } from '../lib/places'

interface Props {
  /**
   * The id of the element that names the list: the first screen's "Olulised
   * kohad" button. Left out on the unknown-place page, whose heading directly
   * before the list already says what it is.
   */
  labelledBy?: string
  /** A place link was activated without a modifier key: open that place's page in the app. */
  onSelect: (place: Place) => void
}

/**
 * Every named place as a link, in the order of the places list, each link
 * the place's name alone. The one list of places in the interface: the
 * first screen's "Olulised kohad" and the unknown-place page both render it,
 * so the two can never offer different places or names. A link with a
 * modifier key or a middle click is left to the browser (new tab or window).
 */
export function PlaceLinks({ labelledBy, onSelect }: Props) {
  return (
    // role="list" because WebKit drops list semantics from lists without bullets.
    <ul className="stop-list place-list" role="list" aria-labelledby={labelledBy}>
      {PLACES.map((p) => (
        <li key={p.slug}>
          <a
            className="stop-link"
            href={placePath(p.slug)}
            data-place={p.slug}
            onClick={(e: MouseEvent<HTMLAnchorElement>) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
              e.preventDefault()
              onSelect(p)
            }}
          >
            <span className="stop-name">{t.places[p.slug].name}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}
