import { useEffect, useState } from 'react'
import { thumbnail } from '../lib/thumbnail'
import { sizeText, title } from '../lib/defaults'
import type { Design, Project } from '../lib/types'

const when = (iso: string) => {
  const d = new Date(iso)
  return isNaN(+d) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

const roots = (d: Design) => d.pieces.filter((p) => !p.parentId)

/** The design's picture, drawn after the page shows so a long list doesn't hold it up. */
function Preview({ d }: { d: Design }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const t = setTimeout(() => setUrl(thumbnail(d)), 0)
    return () => clearTimeout(t)
  }, [d])
  return <div className="pcard-pic">{url ? <img src={url} alt="" /> : d.pieces.length ? null : <span>Nothing drawn yet</span>}</div>
}

function DesignCard({ d, onOpen, children }: { d: Design; onOpen: () => void; children?: React.ReactNode }) {
  const top = roots(d)
  return (
    <div className="pcard">
      <button className="pcard-main" onClick={onOpen}>
        <Preview d={d} />
        <strong>{d.name || 'Untitled design'}</strong>
        <small>
          {d.pieces.length} {d.pieces.length === 1 ? 'piece' : 'pieces'} · saved {when(d.updatedAt)}
        </small>
        <ul>
          {top.slice(0, 3).map((p) => (
            <li key={p.id}>
              {title(p)} <span>{sizeText(p)}</span>
            </li>
          ))}
          {top.length > 3 && <li className="more">+ {top.length - 3} more</li>}
        </ul>
      </button>
      {children && <div className="pcard-actions">{children}</div>}
    </div>
  )
}

export function ProjectsPage(props: {
  projects: Project[]
  designs: Design[]
  status: React.ReactNode
  onOpenProject: (id: string) => void
  onNewProject: () => void
  onOpenDesign: (d: Design) => void
  onBack: () => void
}) {
  const { projects, designs, status, onOpenProject, onNewProject, onOpenDesign, onBack } = props
  const [q, setQ] = useState('')
  const match = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase())
  const shown = projects.filter((p) => !q.trim() || match(p.name) || match(p.address))
  const ids = new Set(projects.map((p) => p.id))
  const loose = designs.filter((d) => !d.projectId || !ids.has(d.projectId)).filter((d) => !q.trim() || match(d.name) || match(d.job))
  const count = (id: string) => designs.filter((d) => d.projectId === id).length
  return (
    <div className="page">
      <header className="page-top">
        <button className="link" onClick={onBack}>
          ← Back to the drawing
        </button>
        <div className="spacer" />
        {status}
      </header>
      <main className="page-body">
        <div className="page-title">
          <h1>Projects</h1>
          <input placeholder="Search projects and designs" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="primary" onClick={onNewProject}>
            + New project
          </button>
        </div>
        {!shown.length && <p className="hint">{q.trim() ? 'No project matches.' : 'No projects yet. Make one for each job and keep all its designs in it.'}</p>}
        <div className="pgrid">
          {shown.map((p) => (
            <button key={p.id} className="pcard pcard-main project" onClick={() => onOpenProject(p.id)}>
              {(() => {
                const latest = designs.find((d) => d.projectId === p.id && d.pieces.length)
                return latest ? <Preview d={latest} /> : <div className="pcard-pic"><span>No designs yet</span></div>
              })()}
              <strong>{p.name || 'Untitled project'}</strong>
              {p.address && <span className="addr">{p.address}</span>}
              <small>
                {count(p.id)} {count(p.id) === 1 ? 'design' : 'designs'} · updated {when(p.updatedAt)}
              </small>
            </button>
          ))}
        </div>
        {loose.length > 0 && (
          <>
            <h2>Not in a project</h2>
            <div className="pgrid">
              {loose.map((d) => (
                <DesignCard key={d.id} d={d} onOpen={() => onOpenDesign(d)} />
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  )
}

export function ProjectPage(props: {
  project: Project
  projects: Project[]
  designs: Design[]
  status: React.ReactNode
  onChange: (p: Project) => void
  onDelete: () => void
  onAllProjects: () => void
  onOpenDesign: (d: Design) => void
  onNewDesign: () => void
  onDuplicate: (d: Design) => void
  onDeleteDesign: (d: Design) => void
  onMoveDesign: (d: Design, projectId: string | undefined) => void
}) {
  const { project: p, projects, designs, status, onChange, onDelete, onAllProjects, onOpenDesign, onNewDesign, onDuplicate, onDeleteDesign, onMoveDesign } = props
  const mine = designs.filter((d) => d.projectId === p.id)
  const others = designs.filter((d) => d.projectId !== p.id)
  return (
    <div className="page">
      <header className="page-top">
        <button className="link" onClick={onAllProjects}>
          ← All projects
        </button>
        <div className="spacer" />
        {status}
      </header>
      <main className="page-body">
        <div className="project-head">
          <input className="project-name" value={p.name} placeholder="Project name" autoFocus={!p.name} onChange={(e) => onChange({ ...p, name: e.target.value })} aria-label="Project name" />
          <input value={p.address} placeholder="Address (optional)" onChange={(e) => onChange({ ...p, address: e.target.value })} aria-label="Address" />
          <textarea value={p.notes} placeholder="Notes (optional)" rows={2} onChange={(e) => onChange({ ...p, notes: e.target.value })} aria-label="Notes" />
        </div>
        <div className="page-title">
          <h2>
            Designs <span className="count">{mine.length}</span>
          </h2>
          {others.length > 0 && (
            <select
              value=""
              onChange={(e) => {
                const d = others.find((x) => x.id === e.target.value)
                if (d) onMoveDesign(d, p.id)
              }}
            >
              <option value="">Add a design you already have…</option>
              {others.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name || 'Untitled design'}
                  {d.projectId ? ` (in ${projects.find((x) => x.id === d.projectId)?.name || 'another project'})` : ''}
                </option>
              ))}
            </select>
          )}
          <button className="primary" onClick={onNewDesign}>
            + New design
          </button>
        </div>
        {!mine.length && <p className="hint">No designs in this project yet.</p>}
        <div className="pgrid">
          {mine.map((d) => (
            <DesignCard key={d.id} d={d} onOpen={() => onOpenDesign(d)}>
              <button className="link" onClick={() => onDuplicate(d)}>
                Duplicate
              </button>
              <button className="link" onClick={() => onMoveDesign(d, undefined)} title="Take it out of this project (it isn't deleted)">
                Take out
              </button>
              <button className="link danger" onClick={() => onDeleteDesign(d)}>
                Delete
              </button>
            </DesignCard>
          ))}
        </div>
        <div className="page-foot">
          <button className="link danger" onClick={onDelete}>
            Delete this project
          </button>
        </div>
      </main>
    </div>
  )
}
