// Inches everywhere. Shop drawings read in fractions to the nearest 1/16".

const DENOM = 16

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

/** 12.5 -> 12-1/2, 0.4375 -> 7/16, 8 -> 8 */
export function fmt(x: number): string {
  if (!Number.isFinite(x)) return '—'
  const neg = x < 0
  const sixteenths = Math.round(Math.abs(x) * DENOM)
  const whole = Math.floor(sixteenths / DENOM)
  const rem = sixteenths % DENOM
  let s: string
  if (rem === 0) s = String(whole)
  else {
    const g = gcd(rem, DENOM)
    const frac = `${rem / g}/${DENOM / g}`
    s = whole === 0 ? frac : `${whole}-${frac}`
  }
  return neg && sixteenths !== 0 ? `-${s}` : s
}

/** Inches with the inch mark: 12-1/2" */
export function fmtIn(x: number): string {
  return `${fmt(x)}"`
}

/**
 * Reads 12, 12.5, 12 1/2, 12-1/2, 1/2, 2'6, 2' 6-1/2", -3/4.
 * Returns null when it can't make sense of the text.
 */
export function parseIn(raw: string): number | null {
  let s = raw.trim().replace(/["”]|in\b/g, '').trim()
  if (s === '') return null
  let sign = 1
  if (s.startsWith('-')) {
    sign = -1
    s = s.slice(1).trim()
  }
  let feet = 0
  const ft = s.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(.*)$/)
  if (ft) {
    feet = parseFloat(ft[1])
    s = ft[2].trim()
    if (s === '') return sign * feet * 12
  }
  let inches: number | null = null
  let m: RegExpMatchArray | null
  if ((m = s.match(/^(\d+(?:\.\d+)?)$/))) inches = parseFloat(m[1])
  else if ((m = s.match(/^(\d+)\s*[- ]\s*(\d+)\s*\/\s*(\d+)$/)))
    inches = parseInt(m[1]) + parseInt(m[2]) / parseInt(m[3])
  else if ((m = s.match(/^(\d+)\s*\/\s*(\d+)$/))) inches = parseInt(m[1]) / parseInt(m[2])
  if (inches === null || !Number.isFinite(inches)) return null
  return sign * (feet * 12 + inches)
}
