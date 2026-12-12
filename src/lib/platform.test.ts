import { describe, expect, it } from 'vitest'
import {
  isHomeScreenApp,
  isOnScreenKeyboardOpen,
  locationSettingsPlace,
  primaryPointerIsCoarse,
  whenLocationPromptAnswered,
} from './platform'

const media = (matching: string[]) => (query: string) => ({ matches: matching.includes(query) })

describe('isHomeScreenApp', () => {
  it('is true in standalone display mode', () => {
    expect(isHomeScreenApp({ matchMedia: media(['(display-mode: standalone)']) })).toBe(true)
  })
  it('is true with the older iOS standalone flag', () => {
    expect(isHomeScreenApp({ matchMedia: media([]), navigator: { standalone: true } })).toBe(true)
  })
  it('is false in a browser tab or without matchMedia', () => {
    expect(isHomeScreenApp({ matchMedia: media([]), navigator: { standalone: false } })).toBe(false)
    expect(isHomeScreenApp({})).toBe(false)
  })
  it('does not throw when matchMedia does', () => {
    expect(
      isHomeScreenApp({
        matchMedia: () => {
          throw new Error('no')
        },
      }),
    ).toBe(false)
  })
})

describe('isOnScreenKeyboardOpen (plan item 2.8)', () => {
  const doc = (clientHeight: number) => ({ documentElement: { clientHeight } })
  it('is true when the visual viewport lost more than a quarter of the layout viewport', () => {
    expect(isOnScreenKeyboardOpen({ visualViewport: { height: 400, scale: 1 }, document: doc(800) })).toBe(true)
    expect(isOnScreenKeyboardOpen({ visualViewport: { height: 599, scale: 1 }, document: doc(800) })).toBe(true)
  })
  it('is false with no keyboard or only a hardware keyboard accessory bar', () => {
    expect(isOnScreenKeyboardOpen({ visualViewport: { height: 800, scale: 1 }, document: doc(800) })).toBe(false)
    expect(isOnScreenKeyboardOpen({ visualViewport: { height: 745, scale: 1 }, document: doc(800) })).toBe(false)
    expect(isOnScreenKeyboardOpen({ visualViewport: { height: 600, scale: 1 }, document: doc(800) })).toBe(false)
  })
  it('does not mistake pinch zoom for a keyboard', () => {
    expect(isOnScreenKeyboardOpen({ visualViewport: { height: 400, scale: 2 }, document: doc(800) })).toBe(false)
    expect(isOnScreenKeyboardOpen({ visualViewport: { height: 200, scale: 2 }, document: doc(800) })).toBe(true)
  })
  it('is false without the visual viewport API or a layout height', () => {
    expect(isOnScreenKeyboardOpen({ visualViewport: null, document: doc(800) })).toBe(false)
    expect(isOnScreenKeyboardOpen({})).toBe(false)
    expect(isOnScreenKeyboardOpen({ visualViewport: { height: 100, scale: 1 }, document: doc(0) })).toBe(false)
  })
})

describe('locationSettingsPlace', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1'
  it('names Safari on an iPhone in a tab and the phone settings from the Home Screen', () => {
    expect(locationSettingsPlace({ navigator: { userAgent: iphone }, matchMedia: media([]) })).toBe('ios-safari')
    expect(locationSettingsPlace({ navigator: { userAgent: iphone, standalone: true } })).toBe('ios-home-screen')
    expect(
      locationSettingsPlace({ navigator: { userAgent: iphone }, matchMedia: media(['(display-mode: standalone)']) }),
    ).toBe('ios-home-screen')
  })
  it('treats an iPad that claims to be a Mac as iOS when it has touch points', () => {
    const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15'
    expect(locationSettingsPlace({ navigator: { userAgent: ipad, maxTouchPoints: 5 }, matchMedia: media([]) })).toBe('ios-safari')
    expect(locationSettingsPlace({ navigator: { userAgent: ipad, maxTouchPoints: 0 }, matchMedia: media([]) })).toBe('browser')
  })
  it('is neutral for Chrome, Firefox and Edge on an iPhone or iPad, whose permission is not in Safari (plan item 2.13)', () => {
    const chrome = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0.6312.52 Mobile/15E148 Safari/604.1'
    const firefox = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/124.0 Mobile/15E148 Safari/605.1.15'
    const edge = 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/122.2365.86 Mobile/15E148 Safari/605.1.15'
    for (const ua of [chrome, firefox, edge]) {
      expect(locationSettingsPlace({ navigator: { userAgent: ua }, matchMedia: media([]) })).toBe('browser')
    }
  })
  it('is neutral everywhere else, even installed on Android', () => {
    const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'
    expect(locationSettingsPlace({ navigator: { userAgent: android }, matchMedia: media(['(display-mode: standalone)']) })).toBe('browser')
    expect(locationSettingsPlace({})).toBe('browser')
  })
})

describe('primaryPointerIsCoarse (idle pause limit)', () => {
  it('is true for a finger, false for a mouse, no pointer or no answer', () => {
    expect(primaryPointerIsCoarse({ matchMedia: media(['(pointer: coarse)']) })).toBe(true)
    expect(primaryPointerIsCoarse({ matchMedia: media(['(pointer: fine)']) })).toBe(false)
    expect(primaryPointerIsCoarse({ matchMedia: media([]) })).toBe(false)
    expect(primaryPointerIsCoarse({})).toBe(false)
    expect(
      primaryPointerIsCoarse({
        matchMedia: () => {
          throw new Error('no')
        },
      }),
    ).toBe(false)
  })
})

describe('whenLocationPromptAnswered', () => {
  const status = (state: string) => {
    const listeners: (() => void)[] = []
    return { state, addEventListener: (_t: 'change', l: () => void) => void listeners.push(l), fire: () => listeners.forEach((l) => l()) }
  }
  it('calls back when a pending prompt is answered', async () => {
    const s = status('prompt')
    let called = 0
    whenLocationPromptAnswered(() => called++, { permissions: { query: async () => s } })
    await Promise.resolve()
    await Promise.resolve()
    expect(called).toBe(0)
    s.fire()
    expect(called).toBe(1)
  })
  it('does not listen when no prompt is pending', async () => {
    const s = status('granted')
    let called = 0
    whenLocationPromptAnswered(() => called++, { permissions: { query: async () => s } })
    await Promise.resolve()
    await Promise.resolve()
    s.fire()
    expect(called).toBe(0)
  })
  it('is silent without a Permissions API or when the query fails', async () => {
    expect(() => whenLocationPromptAnswered(() => undefined, {})).not.toThrow()
    whenLocationPromptAnswered(() => undefined, { permissions: { query: async () => Promise.reject(new Error('no')) } })
    await Promise.resolve()
  })
})
