import { t } from '../i18n'
import type { VisibleTimeParts } from '../i18n/et'
import type { DepartureRow } from '../lib/departures'

/**
 * One list item per departure group. Screen readers get one sentence per
 * row ("Buss 21 suunas Landi, 3 minuti pärast, seejärel 17 minuti pärast.");
 * the visible block is hidden from them so a row is one swipe on iOS, not
 * four. The sentence is laid over the whole row with zero opacity, so touch
 * exploration finds it anywhere on the row.
 *
 * The visible block: the line box, the mode word, then a
 * line holding the destination and, while live, the next departure, then
 * the following departure, or while stale the one stale sentence. Wide rows
 * put the box beside the line and the mode word under the destination with
 * the following departure at the row's end; the next time stays beside the
 * destination while the destination's longest word and the time fit side by
 * side, and moves under it, still at the row's end, when they do not.
 * Narrow rows, and rows at large text, stack the parts. Nothing in it
 * reaches assistive technology, so its order and wrappers are free.
 *
 * Never a live region: refreshes change the rows silently.
 */
export function DepartureList({ rows, named = true }: { rows: DepartureRow[]; named?: boolean }) {
  return (
    // role="list" because WebKit drops list semantics from lists without bullets.
    // On the stop page the list is named "Väljumised". On a place page each
    // list follows its stop's heading directly and has no name (`named`
    // false): the heading already says which stop it is, and a name taken
    // from it would make a screen reader say the long heading twice.
    <ul
      className="departure-list"
      role="list"
      aria-label={named ? t.stop.departuresListName : undefined}
    >
      {rows.map((row) => {
        const times = t.stop.rowVisibleTimes(row)
        return (
          <li key={row.key} className="departure" data-stale={row.stale ? 'true' : undefined}>
            <span className="row-sentence">{t.stop.rowSpoken(row)}</span>
            <div className="departure-visual" aria-hidden="true">
              <span className="departure-number">{row.line}</span>
              <span className="departure-mode">{t.stop.modeName(row.mode)}</span>
              {/* The destination and the next time share a line while both fit, and the time moves under it when not. */}
              <span className="departure-line">
                <span className="departure-destination">{row.destination}</span>
                {times.nextParts && (
                  <span className="departure-next">
                    <TimeParts parts={times.nextParts} />
                  </span>
                )}
              </span>
              {times.nextParts ? (
                <span className="departure-after">
                  {times.afterParts ? (
                    <>
                      {times.afterParts.lead} <TimeParts parts={times.afterParts.time} />
                    </>
                  ) : (
                    times.after
                  )}
                </span>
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
