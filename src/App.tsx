import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addPiece, duplicatePiece, insertTransition, openPorts, place, portOf, removePiece, updatePiece, type Target } from './lib/assembly'
import {
  exampleDesign,
  newBox,
  newBoot,
  newCap,
  newDesign,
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
  extensionSize,
  sizeText,
  title,
} from './lib/defaults'
import { boxMatrix, clampOpening, fromLayout, reshapeBox } from './lib/boxedit'
import { isValid, outlineOf, simplify } from './lib/outline'
import { deleteDesign, download, exportFile, importFile, loadCurrent, loadDesigns, loadSettings, safeName, saveDesign, saveSettings } from './lib/storage'
import type { Box, Design, Face, Piece, Profile, Settings } from './lib/types'
import { parseIn } from './lib/units'
import { Inspector } from './components/Inspector'
import { ShopSheet } from './components/ShopSheet'
import { extensionOf } from './lib/extension'
import { Viewport, type Placing, type ViewportApi } from './components/Viewport'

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

/** Width, height, depth typed for a new box. */
function BoxForm({ onMake }: { onMake: (w: number, h: number, l: number) => void }) {
  const [vals, setVals] = useState(['84', '24', '36'])
  const nums = vals.map((v) => parseIn(v))
  const ok = nums.every((n) => n !== null && n >= 0.25)
  return (
    <form
      className="box-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (ok) onMake(nums[0]!, nums[1]!, nums[2]!)
      }}
    >
      <div className="row3">
        {['Width', 'Height', 'Depth'].map((label, i) => (
          <label key={label} className="field">
            <span>{label}</span>
            <input
              value={vals[i]}
              inputMode="decimal"
              className={nums[i] === null ? 'bad' : ''}
              onChange={(e) => setVals((v) => v.map((x, j) => (j === i ? e.target.value : x)))}
            />
          </label>
        ))}
      </div>
      <button className="primary" disabled={!ok}>
        Make box / plenum
      </button>
      <small className="hint">Inches. 7' or 84 both work. Stretch it and add openings after.</small>
    </form>
  )
}

export default function App() {
  const [design, setDesign] = useState<Design>(() => loadCurrent())
  const [past, setPast] = useState<Design[]>([])
  const [future, setFuture] = useState<Design[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [selOpening, setSelOpening] = useState<string | null>(null)
  const [selFace, setSelFace] = useState<Face | null>(null)
  const [placing, setPlacing] = useState<Placing>(null)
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
  const [mode, setMode] = useState<'design' | 'shop'>('design')
  const [snapshot, setSnapshot] = useState<string | null>(null)
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [openList, setOpenList] = useState(false)
  const api = useRef<ViewportApi | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const placed = useMemo(() => place(design), [design])

  useEffect(() => {
    const t = setTimeout(() => saveDesign({ ...design, updatedAt: new Date().toISOString() }), 300)
    return () => clearTimeout(t)
  }, [design])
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return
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
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo, remove, removeOpening, select, selected, selOpening, selFace, placing, shapeEdit, selCorner, removeCorner, endShape])

  const switchTo = (d: Design) => {
    saveDesign(design)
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

  const openShop = () => {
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
      setMode('shop')
    }, 150)
  }

  const selPl = selected ? placed.get(selected) : undefined
  const targetPort = target ? portOf(placed.get(target.pieceId), target.port) : undefined
  const mismatches = [...placed.values()].filter((p) => p.mismatch).length
  const designs = Object.values(loadDesigns()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  if (mode === 'shop')
    return (
      <ShopSheet
        design={design}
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
        <input className="name" value={design.name} onChange={(e) => setDesign({ ...design, name: e.target.value })} aria-label="Design name" />
        <input className="job" placeholder="Job / address (optional)" value={design.job} onChange={(e) => setDesign({ ...design, job: e.target.value })} />
        <div className="spacer" />
        <button onClick={undo} disabled={!past.length} title="Undo (Ctrl+Z)">
          Undo
        </button>
        <button onClick={redo} disabled={!future.length} title="Redo (Ctrl+Shift+Z)">
          Redo
        </button>
        <div className="menu">
          <button onClick={() => setOpenList((o) => !o)}>Designs ▾</button>
          {openList && (
            <div className="dropdown">
              <button onClick={() => switchTo(newDesign())}>+ New design</button>
              <button onClick={() => switchTo(exampleDesign())}>+ New from example</button>
              <button onClick={() => fileRef.current?.click()}>Open file…</button>
              <button onClick={() => exportFile(design)}>Save as file…</button>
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
                        if (confirm(`Delete "${d.name}" from this browser?`)) {
                          deleteDesign(d.id)
                          setOpenList(false)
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
        <button onClick={() => download(`${safeName(design.name)}.png`, api.current?.capture() ?? '')}>Export image</button>
        <button className="primary" onClick={openShop} disabled={!design.pieces.length}>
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

      <aside className="left">
        {targetPort && (
          <>
            <h4>Add onto the selected opening</h4>
            <p className="hint">{profileText(targetPort.profile)}. A different size or shape gets a transition between them automatically.</p>
            <div className="palette">
              {ATTACH.map((m) => (
                <button key={m.label} onClick={() => attach(m)}>
                  <strong>{m.label}</strong>
                  <small>{m.hint}</small>
                </button>
              ))}
            </div>
          </>
        )}

        <h4>New box / plenum</h4>
        <BoxForm onMake={(w, h, l) => makeNew({ ...newBox(w, h, l), name: 'Plenum' })} />

        <h4>Other new pieces</h4>
        <div className="palette">
          {NEW_PIECES.map((m) => (
            <button key={m.label} onClick={() => makeNew(m.make(null))}>
              <strong>{m.label}</strong>
              <small>{m.hint}</small>
            </button>
          ))}
        </div>

        <h4>Pieces in this design</h4>
        <ol className="parts-list">
          {[...placed.values()]
            .filter((pl) => pl.root === pl.piece.id)
            .map((pl) => {
              // a box set into this piece is part of it: listed inside its entry, not as a piece of its own
              const exts = [...placed.values()].filter((k) => k.root === pl.piece.id && k.piece.id !== pl.piece.id)
              return (
                <li key={pl.piece.id} className={exts.length ? 'with-ext' : ''}>
                  <button className={pl.piece.id === selected ? 'on' : ''} onClick={() => select(pl.piece.id)}>
                    <span className="mark">{pl.mark}</span>
                    <span className="pl-text">
                      <strong>{title(pl.piece)}</strong>
                      <small>{sizeText(pl.piece)}</small>
                    </span>
                    {pl.mismatch && <span className="dot" title="Size doesn't match its joint" />}
                  </button>
                  {exts.map((k) => {
                    const e = extensionOf(k, k.piece.parentId ? placed.get(k.piece.parentId) : undefined)
                    return (
                      <button key={k.piece.id} className={`ext${k.piece.id === selected ? ' on' : ''}`} onClick={() => select(k.piece.id)}>
                        <span className="pl-text">
                          <strong>+ {title(k.piece).toLowerCase()}</strong>
                          <small>{e ? extensionSize(e) : sizeText(k.piece)}</small>
                        </span>
                      </button>
                    )
                  })}
                </li>
              )
            })}
          {!design.pieces.length && <li className="empty">Nothing yet. Make a box above or pick a piece.</li>}
        </ol>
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
          <label className="check">
            <input type="checkbox" checked={present} onChange={(e) => setPresent(e.target.checked)} />
            Client view
          </label>
          <label className="check" title="Walls see-through, to show where a box goes into another">
            <input type="checkbox" checked={xray} onChange={(e) => setXray(e.target.checked)} />
            See-through
          </label>
          <label className="check">
            <input type="checkbox" checked={showMarks} onChange={(e) => setShowMarks(e.target.checked)} />
            Piece numbers
          </label>
        </div>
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
            <h4>How it works</h4>
            <ol>
              <li>
                Type a size under <strong>New box / plenum</strong> (like 84 x 24 x 36) and make it. Or pick a transition, boot or
                other piece.
              </li>
              <li>
                Click the piece. Drag the orange arrows to stretch it, or type exact sizes on the right. <b>Edit shape</b> lets you drag its corners and add corners for an L, a notch or a cut corner.
              </li>
              <li>Click a face to pick it, then set it open or closed on the right. Open faces show open: the inside of the metal is teal, the outside grey.</li>
              <li>
                <strong>+ Round</strong> or <strong>+ Rect</strong>, then click a face to cut an opening there. Drag an opening to
                slide it; its distances from the edges show as you go.
              </li>
              <li>Each piece is its own part. To hang a transition or boot on an opening, click the opening and pick it on the left.</li>
              <li>
                <strong>Client view</strong> shows the sizes for a clean picture; <strong>Export image</strong> saves it.{' '}
                <strong>Shop sheet</strong> gives the fabricator dimensioned drawings of every piece. Print it or save a PDF.
              </li>
            </ol>
            <p className="hint">Drag to orbit, right-drag to pan, scroll to zoom. Ctrl+Z undoes. Designs save in this browser.</p>
          </div>
        )}
      </aside>
    </div>
  )
}
