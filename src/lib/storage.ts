// This browser's copy (localStorage) and design files. Online saving, when set up, is in cloud.ts.
import { exampleDesign } from './defaults'
import type { Design, Project, Settings } from './types'

const DESIGNS = 'sheetmetal.v1.designs'
const CURRENT = 'sheetmetal.v1.current'
const SETTINGS = 'sheetmetal.v1.settings'
const PROJECTS = 'sheetmetal.v1.projects'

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

/** Keep a copy of a design in this browser without making it the open one. */
export function cacheDesign(d: Design) {
  const all = loadDesigns()
  all[d.id] = d
  localStorage.setItem(DESIGNS, JSON.stringify(all))
}

/** What a design holds, without its save time: equal keys mean nothing changed. */
export const contentKey = (d: Design) => JSON.stringify([d.id, d.name, d.job, d.projectId ?? null, d.pieces])

export function loadProjects(): Record<string, Project> {
  return read<Record<string, Project>>(PROJECTS, {})
}

export function saveProject(p: Project) {
  const all = loadProjects()
  all[p.id] = p
  localStorage.setItem(PROJECTS, JSON.stringify(all))
}

export function deleteProject(id: string) {
  const all = loadProjects()
  delete all[id]
  localStorage.setItem(PROJECTS, JSON.stringify(all))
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
