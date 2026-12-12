import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PRESS_FOCUS_WINDOW_MS } from '../lib/focus'
import { usePressRecord } from './usePressRecord'

describe('usePressRecord', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  function setup() {
    const button = document.createElement('button')
    const field = document.createElement('input')
    document.body.append(button, field)
    ;(document.activeElement as HTMLElement | null)?.blur()
    const { result, unmount } = renderHook(() => usePressRecord())
    return { record: result.current, button, field, unmount }
  }

  it('is false before any press', () => {
    const { record, unmount } = setup()
    expect(record.stillHere()).toBe(false)
    unmount()
  })

  it('a press with focus left on the body (WebKit) counts as still here', () => {
    const { record, button, unmount } = setup()
    record.record(button)
    expect(document.activeElement).toBe(document.body)
    expect(record.stillHere()).toBe(true)
    unmount()
  })

  it('a press with focus on the control (Chromium) counts as still here, and the control taking focus again does not forget it', () => {
    const { record, button, unmount } = setup()
    button.focus()
    record.record(button)
    button.blur()
    button.focus()
    expect(record.stillHere()).toBe(true)
    unmount()
  })

  it('focus landing on anything else forgets the press, even if focus later returns to the body', () => {
    const { record, button, field, unmount } = setup()
    record.record(button)
    field.focus()
    expect(record.stillHere()).toBe(false)
    field.blur()
    expect(document.activeElement).toBe(document.body)
    expect(record.stillHere()).toBe(false)
    unmount()
  })

  it('clear forgets the press', () => {
    const { record, button, unmount } = setup()
    record.record(button)
    record.clear()
    expect(record.stillHere()).toBe(false)
    unmount()
  })

  it('forgets the press after the time window, because a screen reader cursor can leave without a focus event', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    try {
      const { record, button, unmount } = setup()
      record.record(button)
      vi.setSystemTime(1_000_000 + PRESS_FOCUS_WINDOW_MS)
      expect(record.stillHere()).toBe(true)
      vi.setSystemTime(1_000_000 + PRESS_FOCUS_WINDOW_MS + 1)
      expect(record.stillHere()).toBe(false)
      unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('extend starts the window again, for a prompt the press opened, and does nothing without a press', () => {
    vi.useFakeTimers({ now: 2_000_000 })
    try {
      const { record, button, unmount } = setup()
      record.extend()
      expect(record.stillHere()).toBe(false)
      record.record(button)
      vi.setSystemTime(2_000_000 + 8_000)
      record.extend()
      vi.setSystemTime(2_000_000 + 8_000 + PRESS_FOCUS_WINDOW_MS)
      expect(record.stillHere()).toBe(true)
      vi.setSystemTime(2_000_000 + 8_000 + PRESS_FOCUS_WINDOW_MS + 1)
      expect(record.stillHere()).toBe(false)
      unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})
