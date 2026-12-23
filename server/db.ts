// Saved designs, for the MCP tools: the same tables the app saves to when signed in (cloud.ts), read
// with a server-only key. Off unless SUPABASE_URL and SUPABASE_SECRET_KEY are set (and the MCP key, in
// http.ts). Schema: supabase/sheetmetal_designs.sql.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { checkDesign } from '../src/lib/share'
import type { Design, Project } from '../src/lib/types'

let client: SupabaseClient | null = null

export const dbEnabled = () => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY)

function db(): SupabaseClient {
  if (!dbEnabled()) throw new Error('Saved designs are not set up on this server.')
  client ??= createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
  return client
}

export interface DesignRow {
  id: string
  name: string
  job: string
  project_id: string | null
  updated_at: string
  pieces: number
}

/** Saved designs, newest first; a word filters by name or job. */
export async function listDesigns(o: { query?: string; projectId?: string; limit?: number } = {}): Promise<DesignRow[]> {
  let q = db().from('sheetmetal_designs').select('id, name, job, project_id, updated_at, data->pieces').order('updated_at', { ascending: false }).limit(o.limit ?? 50)
  if (o.projectId) q = q.eq('project_id', o.projectId)
  if (o.query) {
    const w = o.query.replace(/[%,()]/g, ' ').trim()
    if (w) q = q.or(`name.ilike.%${w}%,job.ilike.%${w}%`)
  }
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return (data as unknown as (Omit<DesignRow, 'pieces'> & { pieces: unknown[] | null })[]).map((r) => ({ ...r, pieces: Array.isArray(r.pieces) ? r.pieces.length : 0 }))
}

export async function getDesign(id: string): Promise<Design> {
  const { data, error } = await db().from('sheetmetal_designs').select('data').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error(`No saved design with id "${id}". Use list_designs.`)
  return checkDesign(data.data)
}

/** A design ready to draw: its project's name and address on the sheet, as the app prints it. */
export async function getDesignForSheet(id: string): Promise<Design> {
  const d = await getDesign(id)
  if (!d.projectId) return d
  const { data, error } = await db().from('sheetmetal_projects').select('data').eq('id', d.projectId).maybeSingle()
  if (error || !data) return d
  const p = data.data as Project
  const job = [p.name, p.address].filter(Boolean).join(' · ')
  return job ? { ...d, job } : d
}

/** Saves a design (new, or over the one with its id): it shows up in the app for everyone signed in. */
export async function saveDesign(d: Design): Promise<Design> {
  const saved = { ...d, updatedAt: new Date().toISOString() }
  const { error } = await db().from('sheetmetal_designs').upsert({ id: saved.id, name: saved.name, job: saved.job, project_id: saved.projectId ?? null, data: saved })
  if (error) throw new Error(error.message)
  return saved
}

export async function listProjects(): Promise<(Project & { designs: number })[]> {
  const [{ data, error }, { data: rows, error: e2 }] = await Promise.all([
    db().from('sheetmetal_projects').select('data').order('updated_at', { ascending: false }),
    db().from('sheetmetal_designs').select('project_id'),
  ])
  if (error || e2) throw new Error((error ?? e2)!.message)
  const count = new Map<string, number>()
  for (const r of rows as { project_id: string | null }[]) if (r.project_id) count.set(r.project_id, (count.get(r.project_id) ?? 0) + 1)
  return (data as { data: Project }[]).map((r) => ({ ...r.data, designs: count.get(r.data.id) ?? 0 }))
}
