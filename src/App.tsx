import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addPiece, duplicatePiece, insertTransition, openPorts, place, portOf, removePiece, updatePiece, type Target } from './lib/assembly'
import {
  exampleDesign,
  newBoot,
  newCap,
  newDesign,
  uid,
  newElbow,
  newPlenum,
  newSlotPlenum,
  newStraight,
  newTransition,
  opening,
  rect,
  profileText,
  rectFor,
  round,
  roundFor,
  setInlet,
  sizeText,
  title,
} from './lib/defaults'
import { boxMatrix, clampOpening, fromLayout, reshapeBox } from './lib/boxedit'
import { isValid, outlineOf, simplify } from './lib/outline'
import { cacheDesign, contentKey, deleteDesign, deleteProject, download, exportFile, importFile, loadCurrent, loadDesigns, loadProjects, loadSettings, safeName, saveDesign, saveProject, saveSettings } from './lib/storage'
import { cloudEnabled, listDesigns, listProjects, mergeDesigns, pushDesign, pushProject, removeDesign, removeProject, signIn, signOut, takeSignInError, useSession } from './lib/cloud'
import { ProjectPage, ProjectsPage } from './components/Projects'
import { decodeDesign, designLink } from './lib/share'
import type { Box, Design, Face, Piece, Profile, Project, Settings } from './lib/types'

import { Inspector } from './components/Inspector'
import { ShopSheet } from './components/ShopSheet'
import { extensionOf } from './lib/extension'
import { Viewport, type Placing, type ViewportApi } from './components/Viewport'
import type { Phase, Status, ToolHooks } from './components/ToolLayer'
import type { Tool } from './lib/tools'

type Maker = { label: string; hint: string; make: (port: Profile | null) => Piece }

/** Pieces you can start on their own. */
const NEW_PIECES: Maker[] = [
  { label: 'Slot diffuser plenum', hint: 'Linear slot box', make: () => newSlotPlenum() },
  { label: 'Supply plenum', hint: 'Sits on a unit, one takeoff', make: () => newPlenum() },
  { label: 'Transition', hint: 'Square to round, reducer, offset', make: () => newTransition(rect(14, 8)) },
  { label: 'Register boot', hint: 'Round collar to register', make: () => newBoot(round(6)) },
  { label: 'Elbow', hint: 'Any angle, rect or round', make: () => newElbow(round(8)) },
  { label: 'Rect duct', hint: 'Straight joint', make: () => newStraight(rect(14, 8)) },
  { label: 'Round duct', hint: 'Straight pipe', make: () => newStraight(round(8)) },
  { label: 'End cap', hint: 'Closes an opening', make: () => newCap(round(8)) },
]

/** Pieces that go on a selected opening. */
const ATTACH: Maker[] = [
  { label: 'Transition', hint: 'Square to round, reducer', make: (p) => newTransition(p ?? rect(14, 8)) },
  { label: 'Register boot', hint: 'To a register', make: (p) => newBoot(p && p.shape === 'round' ? p : round(6)) },
  { label: 'Duct', hint: 'Same size, straight', make: (p) => newStraight(p ?? round(8)) },
  { label: 'Elbow', hint: 'Same size', make: (p) => newElbow(p ?? round(8)) },
  { label: 'Round duct', hint: 'Square to round goes in', make: (p) => newStraight(p ? roundFor(p) : round(8)) },
  { label: 'Rect duct', hint: 'Round to square goes in', make: (p) => newStraight(p ? rectFor(p) : rect(14, 8)) },
  { label: 'Slot diffuser plenum', hint: 'Reducer goes in if needed', make: (p) => (p ? setInlet(newSlotPlenum(), p) : newSlotPlenum()) },
  { label: 'End cap', hint: 'Closes it', make: (p) => newCap(p ?? round(8)) },
]

const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: 'select', label: 'Select', key: 'Space' },
  { id: 'rect', label: 'Rectangle', key: 'R' },
  { id: 'pen', label: 'Pen', key: 'L' },
  { id: 'pull', label: 'Push/Pull', key: 'P' },
  { id: 'hole', label: 'Rect hole', key: 'H' },
  { id: 'round', label: 'Round hole', key: 'C' },
  { id: 'move', label: 'Move', key: 'M' },
  { id: 'merge', label: 'Merge', key: 'G' },
]
const TOOL_KEYS: Record<string, Tool> = { ' ': 'select', v: 'select', r: 'rect', l: 'pen', p: 'pull', h: 'hole', c: 'round', m: 'move', g: 'merge' }

function ToolIcon({ id }: { id: Tool }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      {id === 'select' && <path {...p} d="M5 3l13 8-6 1.5L9 19z" />}
      {id === 'rect' && <rect {...p} x="3.5" y="6" width="17" height="12" />}
      {id === 'pen' && <path {...p} d="M4 19l4-12 8 3 4 9zM4 19h16" />}
      {id === 'pull' && (
        <>
          <path {...p} d="M4 15l8 4 8-4-8-4z" />
          <path {...p} d="M12 13V3M8.5 6.5L12 3l3.5 3.5" />
        </>
      )}
      {id === 'hole' && (
        <>
          <rect {...p} x="3" y="4" width="18" height="16" />
          <rect {...p} x="8" y="9" width="8" height="6" strokeDasharray="2 2" />
        </>
      )}
      {id === 'move' && <path {...p} d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" />}
      {id === 'merge' && (
        <>
          <rect {...p} x="2.5" y="8" width="9" height="9" />
          <rect {...p} x="11.5" y="5" width="10" height="12" />
          <path {...p} d="M11.5 10.5h0" />
        </>
      )}
      {id === 'round' && (
        <>
          <rect {...p} x="3" y="4" width="18" height="16" />
          <circle {...p} cx="12" cy="12" r="4" strokeDasharray="2 2" />
        </>
      )}
    </svg>
  )
}

/** Typing a number while a tool is going: these keys go to the measurement box. */
const TYPED = /^[0-9.,/'"xX\- ]$/

/** Pages live in the address hash: #/projects, #/projects/<id>; no hash = the drawing. */
type Route = { page: 'editor' } | { page: 'projects' } | { page: 'project'; id: string }
function readRoute(): Route {
  const h = location.hash.replace(/^#\/?/, '')
  if (h === 'projects') return { page: 'projects' }
  const m = /^projects\/([\w-]+)$/.exec(h)
  return m ? { page: 'project', id: m[1] } : { page: 'editor' }
}
/**
 * A design link (#d=…, from "Copy link for Claude" or the MCP tools) opens that design. It never writes
 * over a different copy of the same design here: then it opens as its own copy. The address is cleared.
 */
function linkDesign(): Design | null {
  if (!location.hash.startsWith('#d=')) return null
  const hash = location.hash
  history.replaceState(null, '', location.pathname + location.search)
  try {
    const d = decodeDesign(hash)
    const mine = loadDesigns()[d.id]
    return mine && contentKey(mine) !== contentKey(d) ? { ...d, id: uid(), name: `${d.name} (from link)` } : d
  } catch (e) {
    setTimeout(() => alert((e as Error).message))
    return null
  }
}
const FROM_LINK = linkDesign()

const byNewest = <T extends { updatedAt: string }>(l: T[]) => [...l].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

export default function App() {
  const [design, setDesign] = useState<Design>(() => FROM_LINK ?? loadCurrent())
  const [past, setPast] = useState<Design[]>([])
  const [future, setFuture] = useState<Design[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [selOpening, setSelOpening] = useState<string | null>(null)
  const [selFace, setSelFace] = useState<Face | null>(null)
  const [placing, setPlacing] = useState<Placing>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [status, setStatus] = useState<Status | null>(null)
  const [typedBuf, setTypedBuf] = useState('')
  const [fitOpen, setFitOpen] = useState(false)
  const toolHooks = useRef<ToolHooks>({ typed: null, cancel: null, arrow: null })
  const onHooks = useCallback((h: ToolHooks) => {
    toolHooks.current = h
  }, [])
  // shape editing belongs to one box: picking another turns it off
  const [shapeFor, setShapeFor] = useState<string | null>(null)
  const [cornerOf, setCornerOf] = useState<{ id: string; i: number } | null>(null)
  const shapeEdit = !!selected && shapeFor === selected
  const selCorner = cornerOf && cornerOf.id === selected ? cornerOf.i : null
  const [target, setTarget] = useState<Target | null>(null)
  const dragBase = useRef<Design | null>(null)
  const [present, setPresent] = useState(false)
  const [showMarks, setShowMarks] = useState(true)
  const [xray, setXray] = useState(false)
  const [shooting, setShooting] = useState(false)
  const [mode, setMode] = useState<'design' | 'shop' | 'field'>('design')
  const [snapshot, setSnapshot] = useState<string | null>(null)
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [openList, setOpenList] = useState(false)
  const api = useRef<ViewportApi | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const placed = useMemo(() => place(design), [design])

  // Saving: this browser right away, online too when signed in. Only real changes count (opening a design
  // doesn't touch its save time), so the newest copy wins when browsers and devices meet.
  const session = useSession()
  const userId = session?.user.id ?? null
  const [online, setOnline] = useState<Design[] | null>(null)
  const [onlineProjects, setOnlineProjects] = useState<Project[] | null>(null)
  const [, setTick] = useState(0)
  const rerender = () => setTick((t) => t + 1)
  const [route, setRoute] = useState<Route>(readRoute)
  const onPage = useRef(route.page !== 'editor')
  useEffect(() => {
    onPage.current = route.page !== 'editor'
  }, [route])
  useEffect(() => {
    const on = () => setRoute(readRoute())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const go = (r: Route) => {
    if (r.page === 'editor') {
      history.pushState(null, '', location.pathname + location.search)
      setRoute(r)
      setTimeout(() => api.current?.fit(), 50)
    } else location.hash = r.page === 'projects' ? '/projects' : `/projects/${r.id}`
  }
  const [cloudState, setCloudState] = useState<'saving' | 'saved' | 'error'>('saved')
  // a design from a link isn't saved here yet
  const lastSaved = useRef(FROM_LINK ? '' : contentKey(design))
  const designRef = useRef(design)
  useEffect(() => {
    designRef.current = design
  }, [design])

  const upload = useCallback((d: Design) => {
    setCloudState('saving')
    pushDesign(d).then(
      () => {
        setCloudState('saved')
        setOnline((l) => (l ? [d, ...l.filter((x) => x.id !== d.id)] : l))
      },
      () => setCloudState('error'),
    )
  }, [])

  const persist = useCallback(
    (d: Design) => {
      if (contentKey(d) === lastSaved.current) return
      const stamped = { ...d, updatedAt: new Date().toISOString() }
      lastSaved.current = contentKey(stamped)
      saveDesign(stamped)
      if (userId) upload(stamped)
    },
    [userId, upload],
  )

  useEffect(() => {
    const t = setTimeout(() => persist(design), 600)
    return () => clearTimeout(t)
  }, [design, persist])

  useEffect(() => {
    const err = takeSignInError()
    if (err) alert(`Sign-in didn't work: ${err}`)
  }, [])

  // On sign-in: upload what only this browser has (or changed here since), bring down the rest.
  useEffect(() => {
    if (!userId) return
    let live = true
    ;(async () => {
      try {
        setCloudState('saving')
        const pm = mergeDesigns(Object.values(loadProjects()), await listProjects())
        for (const p of pm.upload) await pushProject(p)
        pm.merged.forEach(saveProject)
        if (live) setOnlineProjects(pm.merged)
        const { upload: up, merged } = mergeDesigns(Object.values(loadDesigns()), await listDesigns())
        for (const d of up) await pushDesign(d)
        merged.forEach(cacheDesign)
        if (!live) return
        setOnline(merged)
        setCloudState('saved')
        const cur = designRef.current
        const newer = merged.find((d) => d.id === cur.id)
        const mine = loadDesigns()[cur.id]?.updatedAt ?? cur.updatedAt
        if (newer && newer.updatedAt > mine && contentKey(newer) !== contentKey(cur)) {
          lastSaved.current = contentKey(newer)
          setDesign(newer)
          setPast([])
          setFuture([])
        }
      } catch {
        if (live) setCloudState('error')
      }
    })()
    return () => {
      live = false
    }
  }, [userId])

  const refreshOnline = () => {
    if (!userId) return
    listProjects().then((l) => {
      l.forEach((p) => {
        const here = loadProjects()[p.id]
        if (!here || p.updatedAt > here.updatedAt) saveProject(p)
      })
      setOnlineProjects(mergeDesigns(Object.values(loadProjects()), l).merged)
    }, () => setCloudState('error'))
    listDesigns().then((l) => {
      l.forEach((d) => {
        const here = loadDesigns()[d.id]
        if (!here || d.updatedAt > here.updatedAt) cacheDesign(d)
      })
      setOnline(mergeDesigns(Object.values(loadDesigns()), l).merged)
    }, () => setCloudState('error'))
  }
  useEffect(() => saveSettings(settings), [settings])

  const commit = useCallback(
    (next: Design) => {
      setPast((p) => [...p.slice(-99), design])
      setFuture([])
      setDesign(next)
    },
    [design],
  )

  const undo = useCallback(() => {
    if (!past.length) return
    setFuture((f) => [design, ...f])
    setDesign(past[past.length - 1])
    setPast((p) => p.slice(0, -1))
  }, [past, design])

  const redo = useCallback(() => {
    if (!future.length) return
    setPast((p) => [...p, design])
    setDesign(future[0])
    setFuture((f) => f.slice(1))
  }, [future, design])

  /** First free outlet of a piece, so the next piece goes on the end. */
  const firstOpen = useCallback(
    (d: Design, id: string): Target | null => {
      const pl = place(d)
      const free = openPorts(d, pl).find((x) => x.pieceId === id)
      return free ? { pieceId: id, port: free.port.key } : null
    },
    [],
  )

  const select = useCallback(
    (id: string | null, port?: string) => {
      setSelected(id)
      setSelOpening(null)
      setSelFace(null)
      if (id !== selected) setPlacing(null)
      if (!id) setTarget(null)
      else if (port) setTarget({ pieceId: id, port })
      else setTarget(design.pieces.find((p) => p.id === id)?.kind === 'box' ? null : firstOpen(design, id))
    },
    [design, firstOpen, selected],
  )

  /** Picking an opening on a box also makes it the place new pieces attach. */
  const selectOpening = useCallback(
    (pieceId: string, openingId: string | null) => {
      if (pieceId !== selected) setPlacing(null)
      setSelected(pieceId)
      setSelOpening(openingId)
      setSelFace(null)
      const free = openingId && openPorts(design, placed).some((x) => x.pieceId === pieceId && x.port.key === openingId)
      setTarget(free ? { pieceId, port: openingId } : null)
    },
    [design, placed, selected],
  )

  /** A face of a box: open or close it. An open face is also somewhere to attach. */
  const selectFace = useCallback(
    (pieceId: string, face: Face | null) => {
      if (pieceId !== selected) setPlacing(null)
      setSelected(pieceId)
      setSelOpening(null)
      setSelFace(face)
      const b = design.pieces.find((p) => p.id === pieceId)
      const full = face && b?.kind === 'box' ? b.openings.find((o) => o.face === face && o.full) : undefined
      const free = full && openPorts(design, placed).some((x) => x.pieceId === pieceId && x.port.key === full.id)
      setTarget(free && full ? { pieceId, port: full.id } : null)
    },
    [design, placed, selected],
  )

  /** Box edits from dragging: shown live, one undo step when you let go. */
  const editBox = useCallback(
    (id: string, box: Box, final: boolean) => {
      if (!dragBase.current) dragBase.current = design
      setDesign(updatePiece(design, id, () => box))
      if (final) {
        const base = dragBase.current
        dragBase.current = null
        setPast((p) => [...p.slice(-99), base])
        setFuture([])
      }
    },
    [design],
  )

  /** A design changed by a tool: live while you move (one undo step for all of it), then set or put back. */
  const editDesign = useCallback(
    (next: Design, phase: Phase) => {
      if (phase === 'live') {
        if (!dragBase.current) dragBase.current = design
        setDesign(next)
        return
      }
      const base = dragBase.current ?? design
      dragBase.current = null
      if (phase === 'cancel') {
        setDesign(base)
        return
      }
      setDesign(next)
      setPast((p) => [...p.slice(-99), base])
      setFuture([])
    },
    [design],
  )

  const pickTool = (t: Tool) => {
    setTool(t)
    setTypedBuf('')
    setPlacing(null)
    setFitOpen(false)
    setShapeFor(null)
  }

  const placeOpening = (pieceId: string, face: Face, u: number, v: number) => {
    if (!placing) return
    const o =
      placing === 'full'
        ? opening({ face, u: 0, v: 0, profile: rect(1, 1), collar: 0, full: true })
        : opening({ face, u, v, profile: placing, collar: 2 })
    commit(updatePiece(design, pieceId, (p) => (p.kind === 'box' ? { ...p, openings: [...p.openings, o] } : p)))
    setPlacing(null)
    setSelOpening(o.id)
    setTarget({ pieceId, port: o.id })
  }

  const makeNew = (piece: Piece) => {
    const { design: next, id } = addPiece(design, piece, null, true)
    commit(next)
    setSelected(id)
    setSelOpening(null)
    setSelFace(null)
    setTarget(null)
    setPlacing(null)
    setTimeout(() => api.current?.fit(), 30)
  }

  const attach = (m: Maker) => {
    if (!target) return
    const port = portOf(placed.get(target.pieceId), target.port)
    const piece = m.make(port?.profile ?? null)
    const { design: next, id } = addPiece(design, piece, target, true)
    commit(next)
    setSelected(id)
    setSelOpening(null)
    setSelFace(null)
    setTarget(firstOpen(next, id))
  }

  const remove = useCallback(
    (id: string) => {
      const gone = design.pieces.find((p) => p.id === id)
      const parent = gone?.parentId ?? null
      let next = removePiece(design, id)
      // a box that sat on another box takes its hole with it
      const host = next.pieces.find((p) => p.id === parent)
      if (gone?.kind === 'box' && gone.openings[0]?.full && host?.kind === 'box')
        next = updatePiece(next, host.id, (p) => ({ ...(p as Box), openings: (p as Box).openings.filter((o) => o.id !== gone.parentPort) }))
      commit(next)
      setSelected(parent)
      setSelOpening(null)
      setSelFace(null)
      setTarget(parent && gone ? { pieceId: parent, port: gone.parentPort } : null)
    },
    [design, commit],
  )

  const removeOpening = useCallback(
    (pieceId: string, openingId: string) => {
      const b = design.pieces.find((p) => p.id === pieceId)
      if (!b || b.kind !== 'box' || (b.parentId && b.openings[0]?.id === openingId)) return
      let next = updatePiece(design, pieceId, (p) => ({ ...(p as Box), openings: (p as Box).openings.filter((o) => o.id !== openingId) }))
      for (const k of design.pieces.filter((p) => p.parentId === pieceId && p.parentPort === openingId)) next = removePiece(next, k.id)
      commit(next)
      setSelOpening(null)
      setSelFace(null)
      setTarget(null)
    },
    [design, commit],
  )

  /** Takes a corner out of a box's shape (it keeps at least three). */
  const removeCorner = useCallback(
    (pieceId: string, i: number) => {
      const pl = placed.get(pieceId)
      if (!pl || pl.piece.kind !== 'box') return
      const pts = outlineOf(pl.piece).filter((_, k) => k !== i)
      if (!isValid(pts)) return
      commit(updatePiece(design, pieceId, (p) => reshapeBox(p as Box, boxMatrix(pl), pts)))
      setCornerOf(null)
    },
    [design, placed, commit],
  )

  /** Done editing the shape: corners left on a straight side go away. */
  const endShape = useCallback(() => {
    const pl = selected ? placed.get(selected) : undefined
    setShapeFor(null)
    setCornerOf(null)
    if (!pl || pl.piece.kind !== 'box' || !pl.piece.outline) return
    const pts = simplify(outlineOf(pl.piece))
    if (pts.length === pl.piece.outline.length) return
    setDesign(updatePiece(design, pl.piece.id, (p) => reshapeBox(p as Box, boxMatrix(pl), pts)))
  }, [design, placed, selected])

  // while a tool is going, numbers you type go to the measurement box; letters pick tools
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (onPage.current || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return
      const stop = () => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      if (tool !== 'select') {
        if (e.key === 'Enter') {
          if (toolHooks.current.typed?.(typedBuf)) setTypedBuf('')
          stop()
          return
        }
        if (e.key === 'Backspace' && typedBuf) {
          setTypedBuf((b) => b.slice(0, -1))
          stop()
          return
        }
        if (TYPED.test(e.key) && (typedBuf || e.key !== ' ')) {
          setTypedBuf((b) => b + e.key)
          stop()
          return
        }
        if (e.key.startsWith('Arrow') && toolHooks.current.arrow?.(e.key)) {
          stop()
          return
        }
        if (e.key === 'Escape') {
          if (typedBuf) setTypedBuf('')
          else if (!toolHooks.current.cancel?.()) pickTool('select')
          stop()
          return
        }
      }
      // X: see through the metal (any tool, even in the middle of a move)
      if (e.key.toLowerCase() === 'x' && !typedBuf && mode === 'design') {
        setXray((v) => !v)
        stop()
        return
      }
      const t = TOOL_KEYS[e.key.toLowerCase()]
      if (t && !typedBuf && mode === 'design') {
        pickTool(t)
        stop()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (onPage.current || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        if (shapeEdit && selCorner !== null) removeCorner(selected, selCorner)
        else if (selOpening) removeOpening(selected, selOpening)
        else remove(selected)
      } else if (e.key === 'Escape') {
        if (shapeEdit) endShape()
        else if (placing) setPlacing(null)
        else if (selOpening) setSelOpening(null)
        else if (selFace) setSelFace(null)
        else select(null)
      }
      else if (e.key === 'f') api.current?.fit()
      else if (e.key === 't') api.current?.view('top')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo, remove, removeOpening, select, selected, selOpening, selFace, placing, shapeEdit, selCorner, removeCorner, endShape])

  const switchTo = (d: Design) => {
    persist(design)
    // a saved design opens without a new save time; a new or imported one gets saved
    lastSaved.current = loadDesigns()[d.id] ? contentKey(d) : ''
    setDesign(d)
    setPast([])
    setFuture([])
    setSelected(null)
    setSelOpening(null)
    setSelFace(null)
    setPlacing(null)
    setTarget(null)
    setOpenList(false)
    setTimeout(() => api.current?.fit(), 50)
  }

  // a design link pasted into this tab while the app is open (one listener for good: re-adding it on
  // every render would drop it in the middle of the very event it's for)
  const switchRef = useRef(switchTo)
  useEffect(() => {
    switchRef.current = switchTo
  })
  useEffect(() => {
    const on = () => {
      const d = linkDesign()
      if (d) switchRef.current(d)
    }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const [copied, setCopied] = useState(false)
  const copyLink = () => {
    navigator.clipboard.writeText(designLink(location.origin, design)).then(
      () => {
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      },
      () => prompt('Copy this link:', designLink(location.origin, design)),
    )
  }

  const openShop = (kind: 'shop' | 'field' = 'shop') => {
    setShooting(true)
    setSelected(null)
    setSelOpening(null)
    setSelFace(null)
    setPlacing(null)
    setTarget(null)
    // let the canvas redraw clean (no grid, numbers only) before taking the picture
    setTimeout(() => {
      // a render, no sizes on it (the drawings have them): framed close
      api.current?.fit(1)
      setSnapshot(api.current?.capture() ?? null)
      setShooting(false)
      setMode(kind)
    }, 150)
  }

  const selPl = selected ? placed.get(selected) : undefined
  const targetPort = target ? portOf(placed.get(target.pieceId), target.port) : undefined
  const mismatches = [...placed.values()].filter((p) => p.mismatch).length
  const designs = (userId && online) || byNewest(Object.values(loadDesigns()))
  const projects = (userId && onlineProjects) || byNewest(Object.values(loadProjects()))
  const project = design.projectId ? projects.find((p) => p.id === design.projectId) : undefined

  // ---- projects: saved like designs (this browser now, online when signed in)
  const projectTimers = useRef(new Map<string, number>())
  const keepProject = (p: Project, now = false) => {
    saveProject(p)
    setOnlineProjects((l) => (l ? byNewest([p, ...l.filter((x) => x.id !== p.id)]) : l))
    rerender()
    if (!userId) return
    clearTimeout(projectTimers.current.get(p.id))
    const send = () =>
      pushProject(p).then(
        () => setCloudState('saved'),
        () => setCloudState('error'),
      )
    if (now) send()
    else projectTimers.current.set(p.id, window.setTimeout(send, 600))
  }
  const updateProject = (p: Project) => keepProject({ ...p, updatedAt: new Date().toISOString() })
  const newProject = () => {
    const p: Project = { version: 1, id: uid(), name: '', address: '', notes: '', updatedAt: new Date().toISOString() }
    keepProject(p, true)
    go({ page: 'project', id: p.id })
  }
  /** Save a design that isn't the open one (duplicate, move). */
  const keepOther = (d: Design) => {
    const stamped = { ...d, updatedAt: new Date().toISOString() }
    cacheDesign(stamped)
    setOnline((l) => (l ? byNewest([stamped, ...l.filter((x) => x.id !== d.id)]) : l))
    rerender()
    if (userId) upload(stamped)
  }
  const openDesign = (d: Design) => {
    if (d.id !== design.id) switchTo(d)
    go({ page: 'editor' })
  }
  const moveDesign = (d: Design, projectId: string | undefined) => {
    if (d.id === design.id) setDesign({ ...design, projectId })
    else keepOther({ ...d, projectId })
  }
  const dropDesign = async (d: Design) => {
    if (userId) await removeDesign(d.id)
    deleteDesign(d.id)
    setOnline((l) => l?.filter((x) => x.id !== d.id) ?? l)
    if (d.id === design.id) {
      // open another one without saving the deleted one back
      const next = byNewest(Object.values(loadDesigns()))[0] ?? exampleDesign()
      lastSaved.current = contentKey(next)
      setDesign(next)
      setPast([])
      setFuture([])
    }
    rerender()
  }
  const deleteOneDesign = (d: Design) => {
    if (!confirm(`Delete "${d.name}"?${userId ? ' It goes for everyone signed in, on every device.' : ''}`)) return
    dropDesign(d).catch((e: Error) => alert(`Couldn't delete it: ${e.message}`))
  }
  const deleteWholeProject = async (p: Project) => {
    const inIt = designs.filter((d) => d.projectId === p.id)
    if (!confirm(`Delete "${p.name}" and its ${inIt.length} ${inIt.length === 1 ? 'design' : 'designs'}?${userId ? ' It goes for everyone signed in.' : ''}`)) return
    try {
      for (const d of inIt) await dropDesign(d)
      if (userId) await removeProject(p.id)
      deleteProject(p.id)
      setOnlineProjects((l) => l?.filter((x) => x.id !== p.id) ?? l)
      go({ page: 'projects' })
    } catch (e) {
      alert(`Couldn't delete it: ${(e as Error).message}`)
    }
  }

  const cloudStatus = cloudEnabled ? (
    session ? (
      <span className={`cloud ${cloudState}`} title={session.user.email}>
        {cloudState === 'saving' ? 'Saving…' : cloudState === 'saved' ? 'Saved online' : 'Not saved online'}
      </span>
    ) : session === null ? (
      <button onClick={() => signIn().catch((e: Error) => alert(e.message))} title="Sign in with Google to keep your designs online">
        Sign in
      </button>
    ) : null
  ) : null

  if (route.page === 'projects')
    return (
      <ProjectsPage
        projects={projects}
        designs={designs}
        status={cloudStatus}
        onOpenProject={(id) => go({ page: 'project', id })}
        onNewProject={newProject}
        onOpenDesign={openDesign}
        onBack={() => go({ page: 'editor' })}
      />
    )
  if (route.page === 'project') {
    const p = projects.find((x) => x.id === route.id)
    if (!p)
      return (
        <div className="page">
          <main className="page-body">
            <p className="hint">{userId === null || online ? "This project isn't here. It may have been deleted." : 'Loading…'}</p>
            <button onClick={() => go({ page: 'projects' })}>All projects</button>
          </main>
        </div>
      )
    return (
      <ProjectPage
        project={p}
        projects={projects}
        designs={designs.map((d) => (d.id === design.id ? design : d))}
        status={cloudStatus}
        onChange={updateProject}
        onDelete={() => deleteWholeProject(p)}
        onAllProjects={() => go({ page: 'projects' })}
        onOpenDesign={openDesign}
        onNewDesign={() => {
          switchTo({ ...newDesign(), projectId: p.id })
          go({ page: 'editor' })
        }}
        onDuplicate={(d) => keepOther({ ...structuredClone(d), id: uid(), name: `${d.name} copy` })}
        onDeleteDesign={deleteOneDesign}
        onMoveDesign={moveDesign}
      />
    )
  }

  if (mode === 'shop' || mode === 'field')
    return (
      <ShopSheet
        kind={mode}
        design={project ? { ...design, job: [project.name, project.address].filter(Boolean).join(' · ') } : design}
        placed={placed}
        settings={settings}
        snapshot={snapshot}
        onSettings={setSettings}
        onBack={() => {
          setMode('design')
          setTimeout(() => api.current?.fit(), 50)
        }}
      />
    )

  return (
    <div className="app">
      <header className="top">
        <div className="brand">Sheet Metal Designer</div>
        <button onClick={() => go({ page: 'projects' })} title="All projects">
          Projects
        </button>
        {project && (
          <button className="crumb" onClick={() => go({ page: 'project', id: project.id })} title="Open this project's page">
            {project.name || 'Untitled project'} ›
          </button>
        )}
        <input className="name" value={design.name} onChange={(e) => setDesign({ ...design, name: e.target.value })} aria-label="Design name" />
        {!project && <input className="job" placeholder="Job / address (optional)" value={design.job} onChange={(e) => setDesign({ ...design, job: e.target.value })} />}
        <div className="spacer" />
        <button onClick={undo} disabled={!past.length} title="Undo (Ctrl+Z)">
          Undo
        </button>
        <button onClick={redo} disabled={!future.length} title="Redo (Ctrl+Shift+Z)">
          Redo
        </button>
        <div className="menu">
          <button
            onClick={() => {
              if (!openList) refreshOnline()
              setOpenList((o) => !o)
            }}
          >
            Designs ▾
          </button>
          {openList && (
            <div className="dropdown">
              {cloudEnabled &&
                (session ? (
                  <div className="dd-note">
                    Saving online as {session.user.email}
                    <button className="link" onClick={() => signOut()}>
                      Sign out
                    </button>
                  </div>
                ) : (
                  <div className="dd-note">
                    Saved in this browser only.
                    <button className="link" onClick={() => signIn().catch((e: Error) => alert(e.message))}>
                      Sign in to save online
                    </button>
                  </div>
                ))}
              <button onClick={() => switchTo(newDesign())}>+ New design</button>
              <button onClick={() => switchTo(exampleDesign())}>+ New from example</button>
              <button onClick={() => fileRef.current?.click()}>Open file…</button>
              <button onClick={() => exportFile(design)}>Save as file…</button>
              <button onClick={copyLink} title="A link with this whole design in it. Paste it to Claude (or anyone): it opens the design, and the sheet metal MCP tools can read it, draw it and package it.">
                {copied ? 'Link copied ✓' : 'Copy link for Claude'}
              </button>
              <hr />
              {designs.map((d) => (
                <div key={d.id} className={`dd-row ${d.id === design.id ? 'on' : ''}`}>
                  <button onClick={() => switchTo(d)}>
                    {d.name}
                    <small>{d.pieces.length} pieces</small>
                  </button>
                  {d.id !== design.id && (
                    <button
                      className="link danger"
                      onClick={() => {
                        if (!userId) {
                          if (confirm(`Delete "${d.name}" from this browser?`)) {
                            deleteDesign(d.id)
                            setOpenList(false)
                          }
                        } else if (confirm(`Delete "${d.name}"? It goes for everyone signed in, on every device.`)) {
                          removeDesign(d.id).then(
                            () => {
                              deleteDesign(d.id)
                              setOnline((l) => l?.filter((x) => x.id !== d.id) ?? l)
                            },
                            (e: Error) => alert(`Couldn't delete it online: ${e.message}`),
                          )
                        }
                      }}
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
        {cloudStatus}
        <button onClick={() => download(`${safeName(design.name)}.png`, api.current?.capture() ?? '')}>Export image</button>
        <button onClick={() => openShop('field')} disabled={!design.pieces.length} title="What your guys do on site: field cuts, what goes where">
          Field sheet
        </button>
        <button className="primary" onClick={() => openShop('shop')} disabled={!design.pieces.length} title="What the shop builds">
          Shop sheet
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            try {
              switchTo(await importFile(f))
            } catch (err) {
              alert((err as Error).message)
            }
          }}
        />
      </header>

      <aside className="left tools">
        {TOOLS.map((t) => (
          <button key={t.id} className={tool === t.id ? 'on' : ''} title={`${t.label} (${t.key})`} onClick={() => pickTool(t.id)}>
            <ToolIcon id={t.id} />
            <span>{t.label}</span>
            <kbd>{t.key}</kbd>
          </button>
        ))}
        <hr />
        <div className="fit-wrap">
          <button className={`fit-btn${fitOpen ? ' on' : ''}${targetPort ? ' hot' : ''}`} onClick={() => setFitOpen((o) => !o)} title="Transitions, elbows, boots, duct, caps">
            <strong>+</strong>
            <span>Fitting</span>
          </button>
          {fitOpen && (
            <div className="fit-menu">
              {targetPort ? (
                <>
                  <h4>Onto the selected opening</h4>
                  <p className="hint">{profileText(targetPort.profile)}. A different size or shape gets a transition between them automatically.</p>
                  <div className="palette">
                    {ATTACH.map((m) => (
                      <button
                        key={m.label}
                        onClick={() => {
                          attach(m)
                          setFitOpen(false)
                        }}
                      >
                        <strong>{m.label}</strong>
                        <small>{m.hint}</small>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="hint">Pick an opening first to put a fitting on it, or start a new piece on its own:</p>
              )}
              <h4>New piece</h4>
              <div className="palette">
                {NEW_PIECES.map((m) => (
                  <button
                    key={m.label}
                    onClick={() => {
                      makeNew(m.make(null))
                      setFitOpen(false)
                      setTool('select')
                    }}
                  >
                    <strong>{m.label}</strong>
                    <small>{m.hint}</small>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>

      <main className="stage">
        <Viewport
          design={design}
          placed={placed}
          xray={xray && !shooting}
          selected={selected}
          selOpening={selOpening}
          selFace={selFace}
          onSelectFace={selectFace}
          target={target}
          placing={placing}
          onSelect={select}
          onSelectOpening={selectOpening}
          onEditBox={editBox}
          tool={mode === 'design' ? tool : 'select'}
          onDesign={editDesign}
          onStatus={setStatus}
          onHooks={onHooks}
          shapeEdit={shapeEdit}
          selCorner={selCorner}
          onSelectCorner={(i) => setCornerOf(selected && i !== null ? { id: selected, i } : null)}
          onPlace={placeOpening}
          present={present || shooting}
          showMarks={showMarks || shooting}
          showSizes={present && !shooting}
          apiRef={api}
        />
        <div className="stage-tools">
          <button onClick={() => api.current?.fit()} title="Fit (F)">
            Fit
          </button>
          <button onClick={() => api.current?.view('top')} title="Look straight down: easiest for drawing flat (T)">
            Top
          </button>
          <button onClick={() => api.current?.view('3d')} title="Back to the 3D view">
            3D
          </button>
          <label className="check">
            <input type="checkbox" checked={present} onChange={(e) => setPresent(e.target.checked)} />
            Client view
          </label>
          <label className="check" title="Walls see-through, to show where a box goes into another">
            <input type="checkbox" checked={xray} onChange={(e) => setXray(e.target.checked)} />
            See-through <kbd>X</kbd>
          </label>
          <label className="check">
            <input type="checkbox" checked={showMarks} onChange={(e) => setShowMarks(e.target.checked)} />
            Piece numbers
          </label>
        </div>
        {tool !== 'select' && status && (
          <div className="statusbar">
            <span className="status-hint">{status.hint}</span>
            {status.moving && (
              // the same as the arrow keys: ↑/↓ up and down, ←/→ back on the floor
              <span className="seg move-way">
                <button className={status.moving === 'floor' ? 'on' : ''} onClick={() => toolHooks.current.arrow?.('ArrowLeft')} title="Slide it on the floor (← →)">
                  Slide
                </button>
                <button className={status.moving === 'up' ? 'on' : ''} onClick={() => toolHooks.current.arrow?.('ArrowUp')} title="Move it up or down (↑ ↓)">
                  Up / down ↕
                </button>
              </span>
            )}
            {status.label && (
              <span className={`vcb${typedBuf ? ' typing' : ''}`}>
                <span>{status.label}</span>
                <output>{typedBuf || status.value || ''}</output>
              </span>
            )}
          </div>
        )}
        {mismatches > 0 && (
          <div className="stage-warn">
            {mismatches} joint{mismatches > 1 ? 's' : ''} don't match in size (shown red).
          </div>
        )}
      </main>

      <aside className="right">
        {selPl ? (
          <Inspector
            key={selPl.piece.id}
            pl={selPl}
            shape={{
              on: shapeEdit,
              onToggle: (on) => {
                if (on) {
                  setShapeFor(selPl.piece.id)
                  setPlacing(null)
                } else endShape()
              },
              corner: selCorner,
              onCorner: (i) => setCornerOf(i === null ? null : { id: selPl.piece.id, i }),
            }}
            ext={extensionOf(selPl, selPl.piece.parentId ? placed.get(selPl.piece.parentId) : undefined) ?? undefined}
            rootTitle={selPl.root !== selPl.piece.id ? title(placed.get(selPl.root)?.piece ?? selPl.piece) : undefined}
            selOpening={selOpening}
            onSelectOpening={(id) => selectOpening(selPl.piece.id, id)}
            selFace={selFace}
            onSelectFace={(f) => selectFace(selPl.piece.id, f)}
            joined={design.pieces.filter((p) => p.parentId === selPl.piece.id && p.kind === 'box' && p.openings[0]?.full).map((p) => p.parentPort)}
            mount={(() => {
              const host = selPl.piece.parentId ? placed.get(selPl.piece.parentId) : undefined
              const hole = host?.piece.kind === 'box' ? host.piece.openings.find((o) => o.id === selPl.piece.parentPort) : undefined
              if (!host || host.piece.kind !== 'box' || !hole || hole.full || selPl.piece.kind !== 'box') return undefined
              const hb = host.piece
              const kid = selPl.piece
              return {
                host: hb,
                hole,
                joint: kid.openings[0],
                onJoint: (closed: boolean) =>
                  commit(
                    updatePiece(design, kid.id, (p) => {
                      const b = p as Box
                      return { ...b, openings: b.openings.map((o, i) => (i === 0 ? { ...o, blank: closed } : o)) }
                    }),
                  ),
                hostMark: host.mark,
                onField: (field: boolean) =>
                  commit(
                    updatePiece(design, hb.id, (p) => {
                      const b = p as Box
                      return { ...b, openings: b.openings.map((o) => (o.id === hole.id ? { ...o, field } : o)) }
                    }),
                  ),
                onMove: (across: number, up: number) =>
                  commit(
                    updatePiece(design, hb.id, (p) => {
                      const b = p as Box
                      return { ...b, openings: b.openings.map((o) => (o.id === hole.id ? clampOpening(b, { ...o, ...fromLayout(b, o.face, across, up) }) : o)) }
                    }),
                  ),
              }
            })()}
            placing={placing}
            onPlacing={setPlacing}
            onChange={(fn) => commit(updatePiece(design, selPl.piece.id, fn))}
            onDelete={() => remove(selPl.piece.id)}
            onDuplicate={() => {
              const { design: next, id } = duplicatePiece(design, selPl.piece.id)
              commit(next)
              select(id)
            }}
            onFixJoint={() => commit(insertTransition(design, selPl.piece.id))}
          />
        ) : (
          <div className="help">
            <h4>Pieces in this design</h4>
            <ol className="parts-list">
              {[...placed.values()]
                .filter((pl) => pl.root === pl.piece.id)
                .map((pl) => (
                  <li key={pl.piece.id}>
                    <button onClick={() => select(pl.piece.id)}>
                      <span className="mark">{pl.mark}</span>
                      <span className="pl-text">
                        <strong>{title(pl.piece)}</strong>
                        <small>{sizeText(pl.piece)}</small>
                      </span>
                      {pl.mismatch && <span className="dot" title="Size doesn't match its joint" />}
                    </button>
                  </li>
                ))}
              {!design.pieces.length && <li className="empty">Nothing yet. Draw something.</li>}
            </ol>
            <h4>How to draw</h4>
            <ol>
              <li>
                <strong>Rectangle</strong> (R): click a corner on the floor, click the opposite corner. Then move up and click: it pulls into a box. Or type{' '}
                <code>48,36</code> Enter, then the height and Enter.
              </li>
              <li>
                <strong>Pen</strong> (L): click every corner of any shape on the floor (an L, an angle). Click the first dot to close it, then pull it up.
              </li>
              <li>
                <strong>Push/Pull</strong> (P): click any face of a box, move, click. It stretches the box that way; type a number for an exact move.
              </li>
              <li>
                Draw a <strong>rectangle on a box face</strong> and pull it out: a box merged on, one piece for the shop. On the top, push it down
                through: a notch.
              </li>
              <li>
                <strong>Rect hole</strong> (H) and <strong>Round hole</strong> (C): draw the opening right on a face.
              </li>
              <li>
                <strong>Move</strong> (M): click a box, slide it, click to set it down. Its sides catch flush on other boxes. Press ↑ to move it up or
                down instead (← or → goes back). Type a number and Enter for an exact move.
              </li>
              <li>
                <strong>Merge</strong> (G): two boxes drawn side by side? Click one, then the other: one piece for the shop. Push/Pull one first so
                it sits flat against the other.
              </li>
              <li>
                <strong>Select</strong> (Space): click a piece to set faces open or closed, gauge, notes. Drag a hole to slide it.
              </li>
            </ol>
            <p className="hint">Drag to turn the piece: grab it and it turns on that spot (works while drawing too), right-drag or Shift+drag to pan, scroll to zoom toward the mouse. Esc stops. Ctrl+Z undoes. Designs save in this browser.</p>
          </div>
        )}
      </aside>
    </div>
  )
}
