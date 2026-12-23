// Optional online saving. Off unless the deployment sets VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY;
// then "Sign in" (Google) saves designs to that Supabase project's `sheetmetal_designs` table
// (schema: supabase/sheetmetal_designs.sql). Without them the app keeps everything in this browser.
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import type { Design, Project } from './types'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
/** Optional Google Workspace domain to pre-pick at sign-in (e.g. example.com). */
const domain = import.meta.env.VITE_GOOGLE_DOMAIN as string | undefined

const client: SupabaseClient | null = url && key ? createClient(url, key, { auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true } }) : null

export const cloudEnabled = client !== null
const TABLE = 'sheetmetal_designs'
const PROJECTS = 'sheetmetal_projects'

/** The signed-in session: undefined while loading, null when signed out. */
export function useSession(): Session | null | undefined {
  const [session, setSession] = useState<Session | null | undefined>(client ? undefined : null)
  useEffect(() => {
    if (!client) return
    let live = true
    client.auth.getSession().then(({ data }) => live && setSession(data.session))
    const { data } = client.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => {
      live = false
      data.subscription.unsubscribe()
    }
  }, [])
  return session
}

export async function signIn() {
  if (!client) return
  const queryParams: Record<string, string> = { prompt: 'select_account' }
  if (domain) queryParams.hd = domain
  const { error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams } })
  if (error) throw error
}

export async function signOut() {
  await client?.auth.signOut()
}

/** A sign-in the server turned down comes back as ?error_description=… : read it once and clean the address. */
export function takeSignInError(): string | null {
  const q = new URLSearchParams(location.search + location.hash.replace(/^#/, '&'))
  const msg = q.get('error_description')
  if (!msg) return null
  history.replaceState(null, '', location.pathname)
  return msg
}

function need(): SupabaseClient {
  if (!client) throw new Error('Online saving is not set up')
  return client
}

export async function listDesigns(): Promise<Design[]> {
  const { data, error } = await need().from(TABLE).select('data').order('updated_at', { ascending: false })
  if (error) throw error
  return (data ?? []).map((r) => r.data as Design).filter((d) => d && d.version === 1 && Array.isArray(d.pieces))
}

export async function pushDesign(d: Design) {
  const { error } = await need().from(TABLE).upsert({ id: d.id, name: d.name, job: d.job, project_id: d.projectId ?? null, data: d })
  if (error) throw error
}

export async function removeDesign(id: string) {
  const { error } = await need().from(TABLE).delete().eq('id', id)
  if (error) throw error
}

export async function listProjects(): Promise<Project[]> {
  const { data, error } = await need().from(PROJECTS).select('data').order('updated_at', { ascending: false })
  if (error) throw error
  return (data ?? []).map((r) => r.data as Project).filter((p) => p && p.version === 1 && p.id)
}

export async function pushProject(p: Project) {
  const { error } = await need().from(PROJECTS).upsert({ id: p.id, name: p.name, address: p.address, data: p })
  if (error) throw error
}

export async function removeProject(id: string) {
  const { error } = await need().from(PROJECTS).delete().eq('id', id)
  if (error) throw error
}

/**
 * Merge this browser's designs (or projects) with the online ones. Newer wins by updatedAt; returns what to upload
 * (only here, or changed here since) and the merged list, newest first.
 */
export function mergeDesigns<T extends { id: string; updatedAt: string }>(local: T[], online: T[]): { upload: T[]; merged: T[] } {
  const byId = new Map(online.map((d) => [d.id, d]))
  const upload: T[] = []
  for (const d of local) {
    const o = byId.get(d.id)
    if (!o || d.updatedAt > o.updatedAt) {
      upload.push(d)
      byId.set(d.id, d)
    }
  }
  const merged = [...byId.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return { upload, merged }
}
