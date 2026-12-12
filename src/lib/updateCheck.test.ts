import { describe, expect, it } from 'vitest'
import { UPDATE_CHECK_INTERVAL_MS, updateCheckDue } from './updateCheck'

describe('updateCheckDue', () => {
  const hour = UPDATE_CHECK_INTERVAL_MS
  it('is due when never checked', () => {
    expect(updateCheckDue(1000, null)).toBe(true)
  })
  it('is not due within the hour and due from the hour on', () => {
    expect(updateCheckDue(10_000 + hour - 1, 10_000)).toBe(false)
    expect(updateCheckDue(10_000 + hour, 10_000)).toBe(true)
    expect(updateCheckDue(10_000 + 5 * hour, 10_000)).toBe(true)
  })
  it('is due when the clock went backwards', () => {
    expect(updateCheckDue(5_000, 10_000)).toBe(true)
  })
  it('the interval is one hour', () => {
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(3_600_000)
  })
})
