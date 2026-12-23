import type { Placed } from '../lib/assembly'
import * as THREE from 'three'
import { MIN_SIZE, boxMatrix, clampOpening, reshapeBox, fromLayout, layout, spacerLayout } from '../lib/boxedit'
import { isShaped, isValid, outlineOf, sideSpans, simplify, stretchOutline, type Pt2 } from '../lib/outline'
import { bendAxis } from '../lib/geometry'
import { defaultGauge, faceName as faceNameOf, openingFits, openingLabel, profileText, rect, round, setFaceOpen, title } from '../lib/defaults'
import { faceAxes } from '../lib/geometry'
import { fmt, fmtIn } from '../lib/units'
import { collarBy, type CollarBy } from '../lib/fabricate'
import { extensionSizeLabels, type Extension } from '../lib/extension'
import type { Box, Face, Opening, Orient, Piece, Turn } from '../lib/types'
import type { Placing } from './Viewport'
import { Choice, Dim, ProfileField, Text } from './fields'

interface Props {
  pl: Placed
  selOpening: string | null
  onSelectOpening: (id: string | null) => void
  selFace: Face | null
  onSelectFace: (f: Face | null) => void
  placing: Placing
  onPlacing: (p: Placing) => void
  /** Openings of this box that another box sits in. */
  joined: string[]
  /** This box sits on another box: where, and how to move it. */
  mount?: { host: Box; hole: Opening; joint: Opening; hostMark: number; onMove: (across: number, up: number) => void; onJoint: (closed: boolean) => void; onField: (field: boolean) => void }
  onChange: (fn: (p: Piece) => Piece) => void
  onDelete: () => void
  onDuplicate: () => void
  onFixJoint: () => void
  /** This box is an extension of a piece: its sizes and faces get named the way the piece's are. */
  ext?: Extension
  /** The piece it belongs to, for the heading. */
  rootTitle?: string
  /** Shape editing (a box on its own): on or off, and the corner picked. */
  shape?: ShapeEdit
}

export interface ShapeEdit {
  on: boolean
  onToggle: (on: boolean) => void
  corner: number | null
  onCorner: (i: number | null) => void
}

const GAUGES = [28, 26, 24, 22, 20, 18, 16]
const FACES: Face[] = ['top', 'bottom', 'left', 'right', 'front', 'back']

export function Inspector({ pl, selOpening, onSelectOpening, selFace, onSelectFace, joined, mount, placing, onPlacing, onChange, onDelete, onDuplicate, onFixJoint, ext, rootTitle, shape }: Props) {
  const p = pl.piece
  const set = <K extends keyof Piece>(k: K, v: Piece[K]) => onChange((x) => ({ ...x, [k]: v }) as Piece)

  return (
    <div className="inspector">
      <div className="insp-head">
        <span className="mark">{pl.mark}</span>
        {pl.root !== p.id && rootTitle ? (
          <span className="crumb">
            <span className="crumb-root">{rootTitle}</span> › <strong>{title(p)}</strong>
          </span>
        ) : (
          <strong>{title(p)}</strong>
        )}
      </div>

      {pl.mismatch && (
        <div className="warn">
          This end doesn't match the {profileText(pl.mismatch)} opening it connects to.
          <button onClick={onFixJoint}>Add a transition</button>
        </div>
      )}

      <section>
        {p.kind === 'straight' && (
          <>
            <ProfileField label="Shape" value={p.profile} onChange={(v) => onChange((x) => ({ ...x, profile: v }) as Piece)} />
            <Dim label="Length" value={p.length} min={0.5} onChange={(v) => onChange((x) => ({ ...x, length: v }) as Piece)} />
          </>
        )}

        {p.kind === 'transition' && (
          <>
            <ProfileField label="Inlet" value={p.from} onChange={(v) => onChange((x) => ({ ...x, from: v }) as Piece)} />
            <ProfileField label="Outlet" value={p.to} onChange={(v) => onChange((x) => ({ ...x, to: v }) as Piece)} />
            <Dim label="Length" value={p.length} min={0.5} onChange={(v) => onChange((x) => ({ ...x, length: v }) as Piece)} />
            <div className="row2">
              <Dim label="Offset left (+) / right (−)" value={p.offsetX} onChange={(v) => onChange((x) => ({ ...x, offsetX: v }) as Piece)} />
              <Dim label="Offset up (+) / down (−)" value={p.offsetY} onChange={(v) => onChange((x) => ({ ...x, offsetY: v }) as Piece)} />
            </div>
          </>
        )}

        {p.kind === 'elbow' && (
          <>
            <ProfileField label="Shape" value={p.profile} onChange={(v) => onChange((x) => ({ ...x, profile: v, gores: v.shape === 'round' ? (x as typeof p).gores || 4 : 0 }) as Piece)} />
            <Dim label="Angle" value={p.angle} min={1} suffix="°" onChange={(v) => onChange((x) => ({ ...x, angle: Math.min(180, v) }) as Piece)} />
            <Dim
              label={p.profile.shape === 'round' ? 'Centerline radius' : 'Throat radius'}
              value={p.radius}
              min={0}
              onChange={(v) => onChange((x) => ({ ...x, radius: v }) as Piece)}
            />
            <Choice<Turn>
              label="Turns"
              value={p.turn}
              options={[
                ['up', 'Up'],
                ['down', 'Down'],
                ['left', 'Left'],
                ['right', 'Right'],
              ]}
              onChange={(v) => onChange((x) => ({ ...x, turn: v }) as Piece)}
            />
            {p.profile.shape === 'round' && (
              <Choice<number>
                label="Pieces"
                value={p.gores}
                options={[
                  [0, 'Smooth'],
                  [3, '3'],
                  [4, '4'],
                  [5, '5'],
                  [7, '7'],
                ]}
                onChange={(v) => onChange((x) => ({ ...x, gores: v }) as Piece)}
              />
            )}
          </>
        )}

        {p.kind === 'cap' && <ProfileField label="Shape" value={p.profile} onChange={(v) => onChange((x) => ({ ...x, profile: v }) as Piece)} />}

        {p.kind === 'box' && (
          <BoxFields
            p={p}
            selOpening={selOpening}
            onSelectOpening={onSelectOpening}
            selFace={selFace}
            onSelectFace={onSelectFace}
            joined={joined}
            placing={placing}
            onPlacing={onPlacing}
            onChange={(fn) => onChange((x) => fn(x as Box))}
            ext={ext}
            shape={shape && !p.parentId ? { ...shape, M: boxMatrix(pl) } : undefined}
          />
        )}
      </section>

      <section>
        {p.kind === 'box' && !p.parentId ? null : p.parentId ? (
          <Choice<number>
            label="Turn on the joint"
            value={p.roll}
            options={[
              [0, '0°'],
              [90, '90°'],
              [180, '180°'],
              [270, '270°'],
            ]}
            onChange={(v) => set('roll', v)}
          />
        ) : null}
        {mount && <MountSpot mount={mount} />}
        {p.kind === 'box' && p.parentId && p.openings[0]?.full && (
          <Dim label="Sinks into the box below it" value={p.sink ?? 0} min={0} onChange={(v) => set('sink', v)} />
        )}
        {p.parentId || p.kind === 'box' ? null : (
          <>
            <Choice<Orient>
              label="Air goes"
              value={p.orient}
              options={[
                ['forward', 'Level'],
                ['side', 'Level ⟂'],
                ['up', 'Up'],
                ['down', 'Down'],
              ]}
              onChange={(v) => set('orient', v)}
            />
            <div className="row3">
              {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                <Dim
                  key={axis}
                  label={axis}
                  value={p.pos[i]}
                  onChange={(v) => {
                    const pos = [...p.pos] as [number, number, number]
                    pos[i] = v
                    set('pos', pos)
                  }}
                />
              ))}
            </div>
          </>
        )}
      </section>

      <section>
        <label className="field">
          <span>Gauge</span>
          <select value={p.gauge ?? ''} onChange={(e) => set('gauge', e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">Default ({defaultGauge(p)} ga)</option>
            {GAUGES.map((g) => (
              <option key={g} value={g}>
                {g} ga
              </option>
            ))}
          </select>
        </label>
        <Dim label="Quantity" value={p.qty} min={1} suffix="pcs" onChange={(v) => set('qty', Math.max(1, Math.round(v)))} />
        <Text label="Name (optional)" value={p.name} onChange={(v) => set('name', v)} />
        <Text label="Notes for the shop" value={p.notes} area onChange={(v) => set('notes', v)} />
      </section>

      <div className="insp-actions">
        <button onClick={onDuplicate}>Duplicate</button>
        <button className="danger" onClick={onDelete}>
          Delete
        </button>
      </div>
    </div>
  )
}

/** A custom shape can cut a whole side away at an angle: then that side is gone. */
const hasFace = (b: Box, f: Face) => f === 'top' || f === 'bottom' || !isShaped(b) || sideSpans(b, f).length > 0

/**
 * A box's shape seen from the top: turn on shape editing to drag its corners,
 * add corners, or type where a corner goes (from the left side and the front).
 */
function ShapeCard({ p, shape, onChange }: { p: Box; shape: ShapeEdit & { M: THREE.Matrix4 }; onChange: (fn: (b: Box) => Box) => void }) {
  const pts = outlineOf(p)
  const i = shape.corner !== null && shape.corner < pts.length ? shape.corner : null
  // the box stays where it is on screen when its overall size changes
  const apply = (b: Box, next: Pt2[]): Box => reshapeBox(b, shape.M, next)
  const setCorner = (x: number, z: number) =>
    onChange((b) => {
      const cur = outlineOf(b)
      const next = cur.map((q, k) => (k === i ? ([x, z] as Pt2) : q))
      return isValid(next) ? apply(b, next) : b
    })
  return (
    <div className="shape-card">
      <div className="shape-head">
        <h4>Shape</h4>
        <button className={shape.on ? 'on' : ''} onClick={() => shape.onToggle(!shape.on)}>
          {shape.on ? 'Done' : 'Edit shape'}
        </button>
      </div>
      {shape.on ? (
        <p className="hint">
          Seen from the top. Drag an orange dot to move a corner. Click a <b>+</b> on a side to add a corner there, then drag it in or out (an L, a notch, a cut corner).
        </p>
      ) : (
        <p className="hint">{isShaped(p) ? `Custom shape, ${pts.length} corners.` : 'A plain rectangle. Edit shape to cut corners, notch it or make an L.'}</p>
      )}
      {shape.on && i !== null && (
        <div className="corner">
          <div className="corner-head">
            <strong>Corner {i + 1}</strong>
            <button
              disabled={pts.length <= 3}
              onClick={() => {
                onChange((b) => {
                  const next = outlineOf(b).filter((_, k) => k !== i)
                  return isValid(next) ? apply(b, next) : b
                })
                shape.onCorner(null)
              }}
            >
              Remove corner
            </button>
          </div>
          <div className="row2">
            <Dim label="From left side" value={pts[i][0] + p.w / 2} onChange={(v) => setCorner(v - p.w / 2, pts[i][1])} />
            <Dim label="From front" value={p.l / 2 - pts[i][1]} onChange={(v) => setCorner(pts[i][0], p.l / 2 - v)} />
          </div>
        </div>
      )}
      {isShaped(p) && (
        <button
          className="link"
          onClick={() => {
            onChange((b) => {
              const { outline: _drop, ...rest } = b
              void _drop
              return { ...rest, openings: rest.openings.map((op) => clampOpening(rest, op)) }
            })
            shape.onCorner(null)
          }}
        >
          Back to a plain rectangle
        </button>
      )}
      {shape.on && pts.length > 4 && simplify(pts).length < pts.length && <p className="hint">Corners on a straight side are dropped when you're done.</p>}
    </div>
  )
}

function BoxFields({
  p,
  selOpening,
  onSelectOpening,
  selFace,
  onSelectFace,
  joined,
  placing,
  onPlacing,
  onChange,
  ext,
  shape,
}: {
  ext?: Extension
  shape?: ShapeEdit & { M: THREE.Matrix4 }
  p: Box
  selOpening: string | null
  onSelectOpening: (id: string | null) => void
  selFace: Face | null
  onSelectFace: (f: Face | null) => void
  joined: string[]
  placing: Placing
  onPlacing: (p: Placing) => void
  onChange: (fn: (b: Box) => Box) => void
}) {
  const setOpening = (id: string, fn: (o: Opening) => Opening) =>
    onChange((b) => ({ ...b, openings: b.openings.map((o) => (o.id === id ? fn(o) : o)) }))
  const resize = (key: 'w' | 'h' | 'l', v: number) =>
    onChange((b) => {
      const nb = { ...b, [key]: v }
      // a custom shape grows from the middle and keeps its cuts the same size
      if (isShaped(b) && key !== 'h') nb.outline = stretchOutline(outlineOf(b), key === 'w' ? 'x' : 'z', b[key], v, 1)
      return { ...nb, openings: nb.openings.map((o) => clampOpening(nb, o)) }
    })
  // An extension's faces and sizes are named the way the piece's are: its
  // "right side" is the piece's right, its far end is its end.
  const faceName = (f: Face) => (!ext ? faceNameOf(f) : f === ext.end ? 'End' : f === p.openings[0]?.face ? 'Joins the piece' : faceNameOf(ext.side(f)))
  const sizes = ext ? extensionSizeLabels(ext) : { w: 'Width', h: 'Height', l: 'Depth' }
  // sticking out is counted from the face: what sinks in isn't part of it
  const sink = p.sink ?? 0
  const keys = (['w', 'h', 'l'] as const).slice().sort((a, b) => Number(sizes[a] === 'Sticks out') - Number(sizes[b] === 'Sticks out'))
  return (
    <>
      <div className="row3">
        {keys.map((k) => {
          const out = sizes[k] === 'Sticks out'
          return (
            <Dim
              key={k}
              label={sizes[k]}
              value={out ? p[k] - sink : p[k]}
              min={MIN_SIZE}
              onChange={(v) => resize(k, out ? v + sink : v)}
            />
          )
        })}
      </div>
      {!p.parentId && !shape?.on && <p className="hint">Or use Push/Pull (P) on a face of the box.</p>}
      {shape && <ShapeCard p={p} shape={shape} onChange={onChange} />}
      {!isShaped(p) && (
      <div className="bends">
        <Dim
          label="Inside bend radius"
          value={p.radius ?? 0}
          min={0}
          onChange={(v) =>
            onChange((b) => {
              const nb = { ...b, radius: v }
              return { ...nb, openings: nb.openings.map((o) => clampOpening(nb, o)) }
            })
          }
        />
        {(p.radius ?? 0) > 0 && (
          <Choice<'w' | 'h' | 'l'>
            label="Bends run along"
            value={bendAxis(p)}
            options={[
              ['w', 'Width'],
              ['h', 'Height'],
              ['l', 'Depth'],
            ]}
            onChange={(v) => onChange((b) => ({ ...b, bendAlong: v }))}
          />
        )}
        <p className="hint">0 is a sharp corner. The four long edges bend round; the ends stay square.</p>
      </div>
      )}

      <h4>Faces</h4>
      <p className="hint">Click a face here or on the box, then set it open or closed.</p>
      <div className="faces">
        {FACES.filter((f) => hasFace(p, f)).map((f) => {
          const open = p.openings.some((o) => o.face === f && o.full && !o.blank)
          return (
            <button key={f} className={`face ${open ? 'open' : ''} ${selFace === f ? 'on' : ''}`} onClick={() => onSelectFace(selFace === f ? null : f)}>
              <strong>{faceName(f)}</strong>
              <small>{open ? 'Open' : 'Closed'}</small>
            </button>
          )
        })}
      </div>
      {selFace && <FaceCard p={p} face={selFace} name={faceName(selFace)} onChange={onChange} />}

      <h4>Openings</h4>
      {placing ? (
        <div className="placing">
          <strong>Click a face on the box to put it there.</strong>
          {placing !== 'full' && <ProfileField label="Shape" value={placing} onChange={(v) => onPlacing(v)} />}
          <button onClick={() => onPlacing(null)}>Cancel (Esc)</button>
        </div>
      ) : (
        <div className="add-opening">
          <button onClick={() => onPlacing(round(8))}>+ Round</button>
          <button onClick={() => onPlacing(rect(12, 8))}>+ Rect</button>
        </div>
      )}
      {!p.openings.some((o) => !o.full) && !placing && <p className="hint">No openings yet. Pick one above, then click where it goes.</p>}

      {p.openings.map((o, i) => {
        const isInlet = !!p.parentId && i === 0
        if (o.full && !isInlet) return null
        const name = openingLabel(p, o)
        const open = o.id === selOpening
        const lay = layout(p, o)
        return (
          <div key={o.id} className={`opening ${open ? 'on' : ''}`}>
            <button className="opening-head" onClick={() => onSelectOpening(open ? null : o.id)}>
              <strong>{name}</strong>
              <span>
                {faceName(o.face)} · {o.full ? (o.blank ? 'closed' : 'open face') : profileText(o.profile)}
              </span>
              {!openingFits(p, o) && <span className="dot" title="Doesn't fit" />}
            </button>
            {open && (
              <div className="opening-body">
                <label className="field">
                  <span>Face</span>
                  <select value={o.face} onChange={(e) => setOpening(o.id, (x) => clampOpening(p, { ...x, face: e.target.value as Face }))}>
                    {FACES.filter((f) => hasFace(p, f)).map((f) => (
                      <option key={f} value={f}>
                        {faceName(f)}
                      </option>
                    ))}
                  </select>
                </label>
                {joined.includes(o.id) && <p className="hint">A box sits in this hole, so its size follows that box. Move the center here or drag it on the box; the box moves with it.</p>}
                {!joined.includes(o.id) && <label className="check">
                  <input type="checkbox" checked={!!o.full} onChange={(e) => setOpening(o.id, (x) => ({ ...x, full: e.target.checked }))} />
                  Whole face open
                </label>}
                {!openingFits(p, o) && <div className="warn">Doesn't fit on this face. Make the box bigger or the opening smaller.</div>}
                {!o.full && (
                  <>
                    {!joined.includes(o.id) && <ProfileField label="Shape" value={o.profile} onChange={(v) => setOpening(o.id, (x) => clampOpening(p, { ...x, profile: v }))} />}
                    <div className="row2">
                      <Dim
                        label={`Center from ${lay.acrossFrom}`}
                        value={lay.across}
                        onChange={(v) => setOpening(o.id, (x) => ({ ...x, ...fromLayout(p, x.face, v, lay.up) }))}
                      />
                      <Dim
                        label={`Center from ${lay.upFrom}`}
                        value={lay.up}
                        onChange={(v) => setOpening(o.id, (x) => ({ ...x, ...fromLayout(p, x.face, lay.across, v) }))}
                      />
                    </div>
                    <div className="row2">
                      <button disabled={Math.abs(o.u) < 1e-6} onClick={() => setOpening(o.id, (x) => ({ ...x, ...fromLayout(p, x.face, lay.across - x.u, lay.up) }))}>
                        {Math.abs(o.u) < 1e-6 ? '✓ Centered' : 'Center it'}
                      </button>
                      <button disabled={Math.abs(o.v) < 1e-6} onClick={() => setOpening(o.id, (x) => ({ ...x, ...fromLayout(p, x.face, lay.across, lay.up - x.v) }))}>
                        {Math.abs(o.v) < 1e-6 ? '✓ Centered' : 'Center it'}
                      </button>
                    </div>
                    <p className="hint">Or drag it on the box: it catches on the center line.</p>
                  </>
                )}
                {!joined.includes(o.id) && <Dim label="Collar" value={o.collar} min={0} onChange={(v) => setOpening(o.id, (x) => ({ ...x, collar: v }))} />}
                {!o.full && (
                  <label className="check">
                    <input type="checkbox" checked={!!o.field} onChange={(e) => setOpening(o.id, (x) => ({ ...x, field: e.target.checked }))} />
                    Cut in the field
                  </label>
                )}
                {!o.full && o.field && !joined.includes(o.id) && o.collar > 0 && (
                  <Choice<CollarBy>
                    label="The collar"
                    value={collarBy(o)}
                    options={[
                      ['shop', 'Shop makes it loose'],
                      ['stock', 'Stock takeoff'],
                      ['flange', 'Our guys bend it'],
                    ]}
                    onChange={(v) => setOpening(o.id, (x) => ({ ...x, fieldCollar: v, stockCollar: undefined }))}
                  />
                )}
                {!o.full && o.field && !joined.includes(o.id) && o.collar > 0 && collarBy(o) === 'shop' && (
                  <Dim label="Flange on the collar" value={o.fieldFlange ?? 1} min={0.25} onChange={(v) => setOpening(o.id, (x) => ({ ...x, fieldFlange: v }))} />
                )}
                {!o.full && o.field && (
                  <p className="hint">
                    {joined.includes(o.id)
                      ? 'The shop builds this box plain. The box in this hole ships loose as its own piece; your guys cut the hole on site and push it in.'
                      : o.collar > 0
                        ? collarBy(o) === 'stock'
                          ? 'The shop builds this box plain. Your guys cut the hole on site and set a stock takeoff.'
                          : collarBy(o) === 'flange'
                            ? `The shop builds this box plain. Your guys cut it open ${fmtIn(o.collar)} smaller all around and bend the metal out into the ${fmtIn(o.collar)} collar.`
                            : `Two pieces: the shop builds this box with no hole and makes the collar on its own, with a ${fmtIn(o.fieldFlange ?? 1)} flange all around to screw it to the box. Your guys cut the hole on site where it ends up.`
                        : 'The shop builds this box plain. Your guys cut the hole on site.'}{' '}
                    The picture still shows it installed.
                  </p>
                )}
                {!joined.includes(o.id) && o.profile.shape === 'rect' && <SpacerFields b={p} o={o} onSet={(patch) => setOpening(o.id, (x) => ({ ...x, ...patch }))} />}
                {!isInlet && (
                  <button
                    className="danger"
                    onClick={() => {
                      onChange((b) => ({ ...b, openings: b.openings.filter((x) => x.id !== o.id) }))
                      onSelectOpening(null)
                    }}
                  >
                    Remove opening
                  </button>
                )}
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}

/** Open or close one whole face; an open face can have a collar (to slip onto a unit). */
function FaceCard({ p, face, name, onChange }: { p: Box; face: Face; name: string; onChange: (fn: (b: Box) => Box) => void }) {
  const full = p.openings.find((o) => o.face === face && o.full)
  const f = faceAxes(face, p.w, p.h, p.l)
  const locked = !!p.parentId && p.openings[0]?.face === face
  const holes = p.openings.filter((o) => o.face === face && !o.full).length
  const setFull = (patch: Partial<Opening>) =>
    onChange((b) => ({ ...b, openings: b.openings.map((o) => (o.id === full?.id ? { ...o, ...patch } : o)) }))
  return (
    <div className="face-card">
      <strong>
        {name} · {fmt(f.du)} x {fmt(f.dv)}
      </strong>
      {locked ? (
        <p className="hint">This face joins the piece it hangs on.</p>
      ) : null}
      {locked && full && (
        <>
          <Dim label="Flange at the joint (0 = none)" value={full.flange ?? 0} min={0} onChange={(v) => setFull({ flange: v, flangeDir: full.flangeDir ?? 'out' })} />
          {!!full.flange && (
            <>
              <Choice<'in' | 'out'>
                label="Flange turned"
                value={full.flangeDir ?? 'out'}
                options={[
                  ['out', 'Out'],
                  ['in', 'In'],
                ]}
                onChange={(v) => setFull({ flangeDir: v })}
              />
              <p className="hint">
                {p.sink
                  ? 'The box is sunk in, so the flange hooks under the skin of the box below, from inside.'
                  : 'Sits on top of the box below. Set "Sinks into" (even 1/16") to hook it under the skin from inside.'}
              </p>
            </>
          )}
        </>
      )}
      {locked ? null : (
        <Choice<'closed' | 'open'>
          label="Face is"
          value={full ? 'open' : 'closed'}
          options={[
            ['closed', 'Closed'],
            ['open', 'Open'],
          ]}
          onChange={(v) => onChange((b) => setFaceOpen(b, face, v === 'open'))}
        />
      )}
      {!full && holes > 0 && <p className="hint">Opening it removes the {holes} opening{holes > 1 ? 's' : ''} on this face.</p>}
      {full && !locked && (
        <>
          <Dim
            label="Flange width (0 = none)"
            value={full.flange ?? 0}
            min={0}
            onChange={(v) => setFull({ flange: v })}
          />
          {!!full.flange && (
            <Choice<'in' | 'out'>
              label="Flange turned"
              value={full.flangeDir ?? 'in'}
              options={[
                ['in', 'In (lip)'],
                ['out', 'Out'],
              ]}
              onChange={(v) => setFull({ flangeDir: v })}
            />
          )}
          <Dim label="Collar around the open face" value={full.collar} min={0} onChange={(v) => setFull({ collar: v })} />
          <SpacerFields b={p} o={full} onSet={setFull} />
        </>
      )}
    </div>
  )
}

/** Flat straps across a long opening so the thin metal doesn't bow in or out. */
function SpacerFields({ b, o, onSet }: { b: Box; o: Opening; onSet: (patch: Partial<Opening>) => void }) {
  const sp = spacerLayout(b, o)
  return (
    <div className="spacers">
      <div className="row2">
        <Dim label="How many spacers (0 = none)" value={o.spacers ?? 0} min={0} suffix="pcs" onChange={(v) => onSet({ spacers: Math.max(0, Math.round(v)) })} />
        {sp && <Dim label="How far in" value={o.spacerWidth ?? 1} min={0.25} onChange={(v) => onSet({ spacerWidth: v })} />}
      </div>
      <p className="hint">
        {sp
          ? `${sp.n} spacer${sp.n > 1 ? 's' : ''} ${sp.inCollar ? 'in the collar' : 'inside'}, ${fmt(sp.pitch)}" apart: flat ${fmt(sp.across)}" x ${fmt(sp.strap)}" plates on edge between the long sides, running in with the air.`
          : 'Spacers inside a long opening hold the sides steady so the metal doesn\'t bow. Type how many and they space themselves evenly.'}
      </p>
    </div>
  )
}

/** Where a box sits on the box below it: its center from that face's edges. Drag it on the box too. */
function MountSpot({ mount }: { mount: NonNullable<Props['mount']> }) {
  const lay = layout(mount.host, mount.hole)
  return (
    <div className="mount-spot">
      <strong>
        Sits on the {faceNameOf(mount.hole.face).toLowerCase()} of {mount.host.name.toLowerCase() || 'the box below'}
      </strong>
      <div className="row2">
        <Dim label={`Center from ${lay.acrossFrom}`} value={lay.across} onChange={(v) => mount.onMove(v, lay.up)} />
        <Dim label={`Center from ${lay.upFrom}`} value={lay.up} onChange={(v) => mount.onMove(lay.across, v)} />
      </div>
      <p className="hint">It's merged into the piece: one click on it picks the whole piece, a double-click opens it here. The blue numbers on the box are the gaps from its edges.</p>
      <Choice<'open' | 'closed'>
        label="Between the two boxes"
        value={mount.joint.blank ? 'closed' : 'open'}
        options={[
          ['open', 'Air flows through'],
          ['closed', 'Closed: no air'],
        ]}
        onChange={(v) => mount.onJoint(v === 'closed')}
      />
      <p className="hint">
        {mount.joint.blank
          ? `Closed: there's metal between the two boxes, so no air goes from one to the other.`
          : `Air flows through: the wall between the two boxes is cut out (${profileText(mount.hole.profile)}), so it's all one open duct.`}
      </p>
      <label className="check">
        <input type="checkbox" checked={!!mount.hole.field} onChange={(e) => mount.onField(e.target.checked)} />
        Set in the field
      </label>
      <p className="hint">
        {mount.hole.field
          ? `The shop builds piece ${mount.hostMark} plain and this box ships loose as its own piece. Your guys cut the ${profileText(mount.hole.profile)} hole on site and push it in. The picture still shows it installed.`
          : 'Check it when this box has to go in on site: the shop builds the box below plain and the shop sheet tells your guys where to cut.'}
      </p>
    </div>
  )
}
