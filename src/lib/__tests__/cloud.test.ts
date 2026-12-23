import { describe, expect, it } from 'vitest'
import { mergeDesigns } from '../cloud'
import type { Design } from '../types'

const d = (id: string, updatedAt: string, name = id): Design => ({ version: 1, id, name, job: '', pieces: [], updatedAt })

describe('mergeDesigns', () => {
  it('uploads designs only this browser has and ones changed here since', () => {
    const local = [d('a', '2026-01-02'), d('b', '2026-01-01', 'old b'), d('c', '2026-01-05')]
    const online = [d('b', '2026-01-03', 'new b'), d('c', '2026-01-04'), d('z', '2026-01-06')]
    const { upload, merged } = mergeDesigns(local, online)
    expect(upload.map((x) => x.id)).toEqual(['a', 'c'])
    expect(merged.map((x) => x.id)).toEqual(['z', 'c', 'b', 'a'])
    expect(merged.find((x) => x.id === 'b')?.name).toBe('new b')
  })
})
