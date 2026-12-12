import { t } from '../i18n'
import type { VisibleTimeParts } from '../i18n/et'
import type { DepartureRow } from '../lib/departures'

/**
 * One list item per departure group. Screen readers get one sentence per
 * row ("Buss 21 suunas Landi, 3 minuti pärast, seejärel 17 minuti pärast.");
 * the visible block is hidden from them so a row is one swipe on iOS, not
 * four. The sentence is laid over the whole row with zero opacity, so touch
 * exploration finds it anywhere on the row (plan item A17).
 *
 * The visible block (DESIGN.md 17.7) is a flat set of parts the stylesheet
 * places: the line box, the destination, the mode word, and while live the
 * next departure and the following one, or while stale the one stale
 * sentence. Wide rows put them in three columns with the times
 * right-aligned; narrow rows, and rows at large text, stack them. Nothing
 * in it reaches assistive technology, so its order and wrappers are free.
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
            <div className="departure-visual" aria-hidden="true">
              <span className="departure-number">{row.line}</span>
              <span className="departure-destination">{row.destination}</span>
              <span className="departure-mode">{t.stop.modeName(row.mode)}</span>
              {times.nextParts ? (
                <>
                  <span className="departure-next">
                    <TimeParts parts={times.nextParts} />
                  </span>
                  <span className="departure-after">
                    {times.afterParts ? (
                      <>
                        {times.afterParts.lead} <TimeParts parts={times.afterParts.time} />
                      </>
                    ) : (
                      times.after
                    )}
                  </span>
                </>
              ) : (
                // The stale line is one sentence in two weights, flowing as prose.
                <span className="departure-times">
                  <span className="departure-next">{times.next}</span>{' '}
                  <span className="departure-after">{times.after}</span>
                </span>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * "graafiku järgi", "kell", then the figure with its unit, which never break
 * apart ("3 min", "18:40"). Separated by real spaces, so the text is the
 * same as the visible text before the split and wraps between words.
 */
function TimeParts({ parts }: { parts: VisibleTimeParts }) {
  return (
    <>
      {parts.qualifier !== null && (
        <>
          <span className="time-qualifier">{parts.qualifier}</span>{' '}
        </>
      )}
      {parts.prefix !== null && (
        <>
          <span className="time-prefix">{parts.prefix}</span>{' '}
        </>
      )}
      <span className="time-figure">
        <span className="time-value">{parts.figure}</span>
        {parts.unit !== null && (
          <>
            {' '}
            <span className="time-unit">{parts.unit}</span>
          </>
        )}
      </span>
    </>
  )
}
