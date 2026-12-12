/** The parts of `window` the check reads, so tests can pass a stand-in. */
export interface DisplayModeSource {
  matchMedia?: (query: string) => { matches: boolean }
  navigator?: { standalone?: boolean }
}

/**
 * True when the app runs from the Home Screen (standalone display mode)
 * rather than in a Safari tab. The location-denied text names a different
 * place to turn location on in each case. `navigator.standalone` is the
 * older iOS flag; the media query covers current iOS and other browsers.
 */
export function isHomeScreenApp(source: DisplayModeSource = window as unknown as DisplayModeSource): boolean {
  if (source.navigator?.standalone === true) return true
  try {
    return source.matchMedia?.('(display-mode: standalone)').matches === true
  } catch {
    return false
  }
}

/** Where the location permission lives, for the denied text. */
export type LocationSettingsPlace = 'ios-safari' | 'ios-home-screen' | 'browser'

/** Chrome, Firefox and Edge on iOS: WebKit underneath, but the permission is not in Safari's settings. */
const IOS_OTHER_BROWSER = /CriOS|FxiOS|EdgiOS/

/**
 * iOS and iPadOS name Safari, or from the Home Screen the device's
 * settings; Chrome, Firefox and Edge on iOS, and every other platform, get
 * the neutral "browser settings". iPadOS reports itself as a Mac, so a Mac
 * with touch points counts as iOS.
 */
export function locationSettingsPlace(
  source: DisplayModeSource & { navigator?: { userAgent?: string; maxTouchPoints?: number } } = window as never,
): LocationSettingsPlace {
  const ua = source.navigator?.userAgent ?? ''
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (source.navigator?.maxTouchPoints ?? 0) > 1)
  if (!ios) return 'browser'
  if (isHomeScreenApp(source)) return 'ios-home-screen'
  return IOS_OTHER_BROWSER.test(ua) ? 'browser' : 'ios-safari'
}

/**
 * The on-screen keyboard counts as open when the visual viewport is shorter
 * than this share of the layout viewport. A keyboard takes about 40 percent
 * of a phone screen; a hardware keyboard's small accessory bar takes far
 * less than a quarter.
 */
export const KEYBOARD_OPEN_VIEWPORT_SHARE = 0.75

/** The parts of `window` the keyboard check reads, so tests can pass a stand-in. */
export interface ViewportSource {
  visualViewport?: { height: number; scale: number } | null
  document?: { documentElement?: { clientHeight: number } }
}

/**
 * True when an on-screen keyboard is showing, judged by how much of the
 * layout viewport the visual viewport has lost. The height is multiplied by
 * the zoom scale so pinch zoom alone does not count. A hardware keyboard on
 * an iPhone, a desktop keyboard, or a browser without the visual viewport
 * API gives false.
 */
export function isOnScreenKeyboardOpen(source: ViewportSource = window as unknown as ViewportSource): boolean {
  const vv = source.visualViewport
  const layoutHeight = source.document?.documentElement?.clientHeight ?? 0
  if (!vv || layoutHeight <= 0) return false
  return vv.height * vv.scale < layoutHeight * KEYBOARD_OPEN_VIEWPORT_SHARE
}

/**
 * True when the primary pointer is coarse: a finger on a phone or tablet.
 * A mouse or trackpad (fine), no pointer at all, or a browser that cannot
 * say, gives false. The idle pause is longer on coarse-pointer devices
 * (src/lib/polling.ts, `idlePauseMs`).
 */
export function primaryPointerIsCoarse(source: DisplayModeSource = window as unknown as DisplayModeSource): boolean {
  try {
    return source.matchMedia?.('(pointer: coarse)').matches === true
  } catch {
    return false
  }
}

/** The part of `navigator` the permission watch reads, so tests can pass a stand-in. */
export interface PermissionsSource {
  permissions?: {
    query: (descriptor: { name: 'geolocation' }) => Promise<{
      state: string
      addEventListener: (type: 'change', listener: () => void, options?: { once?: boolean }) => void
    }>
  }
}

/**
 * Calls `onAnswered` once when a location permission prompt that is open
 * now has been answered. Does nothing when no prompt is pending or the
 * browser has no Permissions API. It reads only the permission's state,
 * never the position.
 */
export function whenLocationPromptAnswered(
  onAnswered: () => void,
  source: PermissionsSource = navigator as unknown as PermissionsSource,
): void {
  try {
    void source.permissions
      ?.query({ name: 'geolocation' })
      .then((status) => {
        if (status.state === 'prompt') status.addEventListener('change', onAnswered, { once: true })
      })
      .catch(() => undefined)
  } catch {
    // No Permissions API, or it refuses this name: the window simply runs from the press.
  }
}
