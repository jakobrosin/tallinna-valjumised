import { describe, expect, it } from 'vitest'
import { PRESS_FOCUS_WINDOW_MS, hasNotMovedOn, withinPressWindow } from './focus'

describe('hasNotMovedOn', () => {
  const body = document.createElement('body')
  const button = document.createElement('button')
  const field = document.createElement('input')

  it('is true on the pressed control (Chromium focuses a button on click)', () => {
    expect(hasNotMovedOn(button, button, body)).toBe(true)
  })
  it('is true on the body (WebKit does not focus a button on click or tap; a removed control drops focus there)', () => {
    expect(hasNotMovedOn(body, button, body)).toBe(true)
    expect(hasNotMovedOn(null, button, body)).toBe(true)
    expect(hasNotMovedOn(body, null, body)).toBe(true)
  })
  it('is false anywhere else', () => {
    expect(hasNotMovedOn(field, button, body)).toBe(false)
    expect(hasNotMovedOn(field, null, body)).toBe(false)
  })
})

describe('withinPressWindow', () => {
  it('is true up to and including the limit, false after it, before the start, or without a start', () => {
    expect(withinPressWindow(1000, 1000)).toBe(true)
    expect(withinPressWindow(1000, 1000 + PRESS_FOCUS_WINDOW_MS)).toBe(true)
    expect(withinPressWindow(1000, 1001 + PRESS_FOCUS_WINDOW_MS)).toBe(false)
    expect(withinPressWindow(1000, 999)).toBe(false)
    expect(withinPressWindow(null, 1000)).toBe(false)
    expect(withinPressWindow(1000, 1500, 400)).toBe(false)
  })
})
