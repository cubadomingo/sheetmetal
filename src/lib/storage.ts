// Everything stays in this browser (localStorage) or in a file you save.
import { exampleDesign } from './defaults'
import type { Design, Settings } from './types'

const DESIGNS = 'sheetmetal.v1.designs'
const CURRENT = 'sheetmetal.v1.current'
const SETTINGS = 'sheetmetal.v1.settings'

function read<T>(k: string, fallback: T): T {
  try {
    const s = localStorage.getItem(k)
    return s ? (JSON.parse(s) as T) : fallback
  } catch {
    return fallback
  }
}

export function loadDesigns(): Record<string, Design> {
  return read<Record<string, Design>>(DESIGNS, {})
}

export function saveDesign(d: Design) {
  const all = loadDesigns()
  all[d.id] = d
  localStorage.setItem(DESIGNS, JSON.stringify(all))
  localStorage.setItem(CURRENT, d.id)
}

export function deleteDesign(id: string) {
  const all = loadDesigns()
  delete all[id]
  localStorage.setItem(DESIGNS, JSON.stringify(all))
}

export function loadCurrent(): Design {
  const all = loadDesigns()
  const id = localStorage.getItem(CURRENT)
  if (id && all[id]) return all[id]
  const any = Object.values(all).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
  return any ?? exampleDesign()
}

export function loadSettings(): Settings {
  return read<Settings>(SETTINGS, { company: '', phone: '' })
}

export function saveSettings(s: Settings) {
  localStorage.setItem(SETTINGS, JSON.stringify(s))
}

export function download(name: string, href: string) {
  const a = document.createElement('a')
  a.href = href
  a.download = name
  a.click()
}

export function exportFile(d: Design) {
  const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  download(`${safeName(d.name)}.sheetmetal.json`, url)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const safeName = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'design'

export async function importFile(file: File): Promise<Design> {
  const d = JSON.parse(await file.text()) as Design
  if (d.version !== 1 || !Array.isArray(d.pieces)) throw new Error('Not a sheet metal design file')
  return d
}
