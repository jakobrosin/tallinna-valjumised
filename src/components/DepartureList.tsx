import { t } from '../i18n'
import type { DepartureRow } from '../lib/departures'

/**
 * One list item per departure group. Screen readers get one sentence per
 * row ("Buss 21 suunas Landi, 3 minuti pärast, seejärel 17 minuti pärast.");
 * the visible block is hidden from them so a row is one swipe on iOS, not
 * four. The sentence is laid over the whole row with zero opacity, so touch
 * exploration finds it anywhere on the row (plan item A17).
 *
 * Never a live region: refreshes change the rows silently.
 */
export function DepartureList({ rows }: { rows: DepartureRow[] }) {
  return (
    // role="list" because WebKit drops list semantics from lists without bullets.
    <ul className="departure-list" role="list" aria-label={t.stop.departuresListName}>
      {rows.map((row) => {
        const times = t.stop.rowVisibleTimes(row)
        return (
          <li key={row.key} className="departure" data-stale={row.stale ? 'true' : undefined}>
            <span className="row-sentence">{t.stop.rowSpoken(row)}</span>
            <div aria-hidden="true">
              <p className="departure-line">
                <span className="departure-mode">{t.stop.modeName(row.mode)}</span>
                <span className="departure-number">{row.line}</span>
                <span className="departure-destination">{row.destination}</span>
              </p>
              <p className="departure-times">
                <strong className="departure-next">{times.next}</strong>
                <span className="departure-after">{times.after}</span>
              </p>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
