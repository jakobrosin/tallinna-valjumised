/**
 * Whether the person is still where they pressed a control, so a focus move
 * that follows from that press may happen. True when focus is on the
 * pressed control or on the document body (or nowhere).
 *
 * The body counts because WebKit (Safari, every iOS browser) does not focus
 * a button on click or tap, so after a press focus is usually still on the
 * body; and when the pressed control is removed from the page, focus falls
 * to the body in every browser. Focus anywhere else means the person has
 * moved on. Callers also forget a press when a focus event lands on any
 * other element after it (see usePressRecord).
 */
export function hasNotMovedOn(active: Element | null, pressed: Element | null, body: Element | null): boolean {
  if (active === null || active === body) return true
  return pressed !== null && active === pressed
}

/**
 * How long after a press a focus move that follows from it may still
 * happen. A focus event elsewhere is not a reliable sign that the person
 * has moved on: a VoiceOver cursor on an iPhone and NVDA's browse cursor
 * read through a page without moving DOM focus. So a result that arrives
 * later than this is announced, and focus stays where it is. Ten seconds
 * covers an ordinary position fix; to be tuned on the device.
 */
export const PRESS_FOCUS_WINDOW_MS = 10_000

/** True while `nowMs` is within the window that started at `startedMs`. */
export function withinPressWindow(startedMs: number | null, nowMs: number, windowMs = PRESS_FOCUS_WINDOW_MS): boolean {
  return startedMs !== null && nowMs >= startedMs && nowMs - startedMs <= windowMs
}
