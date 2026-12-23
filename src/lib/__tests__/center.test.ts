import { describe, expect, it } from 'vitest'
import { catchCenter, catchEdge } from '../boxedit'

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

describe('catchEdge', () => {
  it('lines a 12" box up with the end of a 48" side', () => {
    expect(catchEdge(17.5, 12, 48)).toBe(18)
    expect(catchEdge(-17.25, 12, 48)).toBe(-18)
    expect(catchEdge(10, 12, 48)).toBe(10)
  })
})
