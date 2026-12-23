import { describe, expect, it } from 'vitest'
import { catchCenter } from '../boxedit'

describe('catchCenter', () => {
  it('pulls a hole onto the center line when it is close', () => {
    // 28" face: catches within 0.84"
    expect(catchCenter(-0.25, 28)).toBe(0)
    expect(catchCenter(0.75, 28)).toBe(0)
    expect(catchCenter(1, 28)).toBe(1)
    // small face: still catches within 1/2"
    expect(catchCenter(0.5, 8)).toBe(0)
    expect(catchCenter(0.75, 8)).toBe(0.75)
  })
})
