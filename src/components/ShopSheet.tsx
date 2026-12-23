import { useEffect, useMemo, useState } from 'react'
import { mergedBuilt, place, shopPieces, type Placed } from '../lib/assembly'
import { boxMatrix, edgeGaps, type EdgeGaps } from '../lib/boxedit'
import { forShop, type FieldCut } from '../lib/fabricate'
import { faceAxes } from '../lib/geometry'
import { newBox, extensionJointText, extensionRows, extensionSize, extensionTitle, faceName, gapText, openingLabel, profileText, spacerNotes, gaugeOf, reachText, sizeText, specRows, title } from '../lib/defaults'
import { extensionOf, type Extension } from '../lib/extension'
import { boxBounds, drawViews, isoView, type IsoBox, type IsoView, type View } from '../lib/drawing'
import { LANGS, sideWord, words, type Lang } from '../lib/i18n'
import type { Box, Design, Face, Opening, Settings, Straight } from '../lib/types'
import { fmtIn } from '../lib/units'
import { isShaped, outlineOf, simplify, wallNormal, walls, wallSize } from '../lib/outline'

interface Props {
  /** shop: what the fabricator builds; field: what the installers do on site */
  kind: 'shop' | 'field'
  design: Design
  placed: Map<string, Placed>
  settings: Settings
  snapshot: string | null
  /** the picture has the piece marks on it (the app's does; the server's doesn't) */
  snapshotMarks?: boolean
  onSettings: (s: Settings) => void
  onBack: () => void
}

const BOX_W = 250
const BOX_H = 190
const PAD = 34

/** A dimension in paper units: line from a to b, ticks at both ends, text in the middle. */
function DimSvg({ x1, y1, x2, y2, text, vertical }: { x1: number; y1: number; x2: number; y2: number; text: string; vertical?: boolean }) {
  const mx = (x1 + x2) / 2
  const my = (y1 + y2) / 2
  return (
    <>
      <line x1={x1} y1={y1} x2={x2} y2={y2} />
      {vertical ? (
        <>
          <line x1={x1 - 4} y1={y1} x2={x1 + 4} y2={y1} />
          <line x1={x2 - 4} y1={y2} x2={x2 + 4} y2={y2} />
          <text x={mx - 5} y={my} textAnchor="middle" stroke="none" transform={`rotate(-90 ${mx - 5} ${my})`}>
            {text}
          </text>
        </>
      ) : (
        <>
          <line x1={x1} y1={y1 - 4} x2={x1} y2={y1 + 4} />
          <line x1={x2} y1={y2 - 4} x2={x2} y2={y2 + 4} />
          <text x={mx} y={my - 4} textAnchor="middle" stroke="none">
            {text}
          </text>
        </>
      )}
    </>
  )
}

function ViewSvg({ view, scale, open, closed }: { view: View; scale: number; open: string; closed: string }) {
  const holes = view.holes ?? []
  const body = view.body ?? view
  const row = 16
  const top = PAD + holes.length * row
  const w = (view.maxX - view.minX) * scale
  const h = (view.maxY - view.minY) * scale
  const W = w + PAD * 2 + 10 + holes.length * row
  const H = h + PAD + top
  const tx = (x: number) => PAD + 10 + (x - view.minX) * scale
  const ty = (y: number) => top + (view.maxY - y) * scale
  const bottom = ty(view.minY) + 16
  const left = tx(view.minX) - 18
  const right = tx(view.maxX) + 10
  const above = ty(view.maxY) - 8
  return (
    <figure className="view">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        {view.open && <rect x={tx(body.minX)} y={ty(body.maxY)} width={(body.maxX - body.minX) * scale} height={(body.maxY - body.minY) * scale} fill={OPEN_FILL} />}
        <g stroke="#111" strokeWidth={1} strokeLinecap="round">
          {view.segs.map(([x1, y1, x2, y2], i) => (
            <line key={i} x1={tx(x1)} y1={ty(y1)} x2={tx(x2)} y2={ty(y2)} />
          ))}
        </g>
        <g stroke="#2a6fb8" strokeWidth={0.8} fill="#2a6fb8" fontSize={11} fontFamily="system-ui, sans-serif">
          <line x1={tx(body.minX)} y1={bottom} x2={tx(body.maxX)} y2={bottom} />
          <line x1={tx(body.minX)} y1={bottom - 4} x2={tx(body.minX)} y2={bottom + 4} />
          <line x1={tx(body.maxX)} y1={bottom - 4} x2={tx(body.maxX)} y2={bottom + 4} />
          <text x={(tx(body.minX) + tx(body.maxX)) / 2} y={bottom + 14} textAnchor="middle" stroke="none">
            {fmtIn(body.maxX - body.minX)}
          </text>
          <line x1={left} y1={ty(body.minY)} x2={left} y2={ty(body.maxY)} />
          <line x1={left - 4} y1={ty(body.minY)} x2={left + 4} y2={ty(body.minY)} />
          <line x1={left - 4} y1={ty(body.maxY)} x2={left + 4} y2={ty(body.maxY)} />
          <text
            x={left - 6}
            y={(ty(body.minY) + ty(body.maxY)) / 2}
            textAnchor="middle"
            stroke="none"
            transform={`rotate(-90 ${left - 6} ${(ty(body.minY) + ty(body.maxY)) / 2})`}
          >
            {fmtIn(body.maxY - body.minY)}
          </text>
        </g>
        {view.open && (
          <text
            x={(tx(body.minX) + tx(body.maxX)) / 2}
            y={(ty(body.minY) + ty(body.maxY)) / 2 + 4}
            textAnchor="middle"
            fill="#c2412d"
            fontSize={12}
            fontWeight={700}
            letterSpacing={2}
            fontFamily="system-ui, sans-serif"
          >
            {open}
          </text>
        )}
        {/* a box face with nothing on it: say so, quietly */}
        {view.body && !view.open && !holes.length && (() => {
          // on a narrow face the word runs up the face; on a tiny one it's left off
          const fw = (body.maxX - body.minX) * scale
          const fh = (body.maxY - body.minY) * scale
          const need = closed.length * 8 + 8
          const up = fw < need && fh >= need
          if (fw < need && !up) return null
          const cx = (tx(body.minX) + tx(body.maxX)) / 2
          const cy = (ty(body.minY) + ty(body.maxY)) / 2
          return (
          <text
            x={cx}
            y={cy + 4}
            transform={up ? `rotate(-90 ${cx} ${cy})` : undefined}
            textAnchor="middle"
            fill="#9aa3ad"
            fontSize={10}
            fontWeight={600}
            letterSpacing={1.5}
            fontFamily="system-ui, sans-serif"
          >
            {closed}
          </text>
          )
        })()}
        {holes.map((o, k) => {
          const cx = tx(o.x)
          const cy = ty(o.y)
          const ya = above - k * row
          const xr = right + 6 + k * row
          return (
            <g key={o.n} stroke="#c2412d" strokeWidth={0.8} fill="#c2412d" fontSize={10} fontFamily="system-ui, sans-serif">
              <line x1={cx - 5} y1={cy} x2={cx + 5} y2={cy} />
              <line x1={cx} y1={cy - 5} x2={cx} y2={cy + 5} />
              <line x1={cx} y1={cy} x2={cx} y2={ya} strokeDasharray="2 2" strokeWidth={0.5} />
              <line x1={cx} y1={cy} x2={xr} y2={cy} strokeDasharray="2 2" strokeWidth={0.5} />
              <line x1={tx(body.minX)} y1={ty(body.maxY)} x2={tx(body.minX)} y2={ya} strokeWidth={0.5} />
              <line x1={tx(body.maxX)} y1={ty(body.minY)} x2={xr} y2={ty(body.minY)} strokeWidth={0.5} />
              <DimSvg x1={tx(body.minX)} y1={ya} x2={cx} y2={ya} text={`${o.n}: ${fmtIn(o.across)}`} />
              <DimSvg x1={xr} y1={ty(body.minY)} x2={xr} y2={cy} text={fmtIn(o.up)} vertical />
              <circle cx={cx + 9} cy={cy - 9} r={6.5} fill="#fff" />
              <text x={cx + 9} y={cy - 5.5} textAnchor="middle" stroke="none" fontWeight={700}>
                {o.n}
              </text>
            </g>
          )
        })}
      </svg>
      <figcaption>{view.name}</figcaption>
    </figure>
  )
}

const ISO_W = 780
const ISO_H = 440
const ISO_PAD = 56
const BLUE = '#2a6fb8'
const RED = '#c2412d'
const OPEN_FILL = '#fbe3df'
const PART = '#1f7a6f'

/** The isometric drawing: visible lines, sizes standing off the edges, opening numbers. */
function IsoSvg({ view, open }: { view: IsoView; open: string }) {
  const sw = Math.max(1e-3, view.maxX - view.minX)
  const sh = Math.max(1e-3, view.maxY - view.minY)
  const scale = Math.min((ISO_W - ISO_PAD * 2) / sw, (ISO_H - ISO_PAD * 2) / sh, 14)
  const w0 = sw * scale + ISO_PAD * 2
  const H = sh * scale + ISO_PAD * 2
  // room for the labels on boxes set into it (about 6.5px a letter)
  let lo = 0
  let hi = w0
  for (const c of view.callouts) {
    const ex = ISO_PAD + (c.at[0] - view.minX) * scale + c.dir[0] * 34 + (c.dir[0] >= 0 ? 17 : -17)
    const len = c.text.length * 6.5
    lo = Math.min(lo, c.dir[0] >= 0 ? ex : ex - len)
    hi = Math.max(hi, c.dir[0] >= 0 ? ex + len : ex)
  }
  const shift = -lo + (lo < 0 ? 6 : 0)
  const W = hi - lo + (lo < 0 ? 6 : 0) + (hi > w0 ? 6 : 0)
  const tx = (x: number) => shift + ISO_PAD + (x - view.minX) * scale
  const ty = (y: number) => ISO_PAD + (view.maxY - y) * scale
  return (
    <figure className="view iso">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        {/* an open face: tinted, with the word on it (drawn over the lines), so nobody reads it as metal */}
        {view.openFaces.map((pts, i) => (
          <polygon key={i} points={pts.map((q) => `${tx(q[0])},${ty(q[1])}`).join(' ')} fill={OPEN_FILL} />
        ))}
        <g stroke="#111" strokeWidth={1.1} strokeLinecap="round">
          {view.segs.map(([x1, y1, x2, y2], i) => (
            <line key={i} x1={tx(x1)} y1={ty(y1)} x2={tx(x2)} y2={ty(y2)} />
          ))}
        </g>
        {view.openFaces.map((pts, i) => {
          const cx = pts.reduce((a, q) => a + tx(q[0]), 0) / pts.length
          const cy = pts.reduce((a, q) => a + ty(q[1]), 0) / pts.length
          return (
            <g key={i}>
              <text x={cx} y={cy + 4} textAnchor="middle" fill={RED} fontSize={12} fontWeight={700} letterSpacing={2} fontFamily="system-ui, sans-serif" stroke="#fff" strokeWidth={3} paintOrder="stroke">
                {open}
              </text>
            </g>
          )
        })}
        {view.dims.map((d, i) => {
          const color = d.part ? PART : BLUE
          // paper y runs up, the svg's runs down
          const ox = d.off[0]
          const oy = -d.off[1]
          const gap = d.part ? 50 : 22
          const ax = tx(d.a[0])
          const ay = ty(d.a[1])
          const bx = tx(d.b[0])
          const by = ty(d.b[1])
          const p1 = [ax + ox * gap, ay + oy * gap]
          const p2 = [bx + ox * gap, by + oy * gap]
          let ang = (Math.atan2(p2[1] - p1[1], p2[0] - p1[0]) * 180) / Math.PI
          if (ang > 90) ang -= 180
          if (ang <= -90) ang += 180
          const mx = (p1[0] + p2[0]) / 2 + ox * 9
          const my = (p1[1] + p2[1]) / 2 + oy * 9
          // tick: short slash across the dimension line
          const tk = (x: number, y: number) => <line x1={x - ox * 4 - oy * 3} y1={y - oy * 4 + ox * 3} x2={x + ox * 4 + oy * 3} y2={y + oy * 4 - ox * 3} />
          return (
            <g key={i} stroke={color} fill={color} strokeWidth={0.8} fontSize={14} fontFamily="system-ui, sans-serif">
              <line x1={ax + ox * 3} y1={ay + oy * 3} x2={p1[0] + ox * 4} y2={p1[1] + oy * 4} strokeWidth={0.5} />
              <line x1={bx + ox * 3} y1={by + oy * 3} x2={p2[0] + ox * 4} y2={p2[1] + oy * 4} strokeWidth={0.5} />
              <line x1={p1[0]} y1={p1[1]} x2={p2[0]} y2={p2[1]} />
              {tk(p1[0], p1[1])}
              {tk(p2[0], p2[1])}
              <text x={mx} y={my} textAnchor="middle" dominantBaseline="middle" stroke="#fff" strokeWidth={4} paintOrder="stroke" fontWeight={600} transform={`rotate(${ang} ${mx} ${my})`}>
                {d.text}
              </text>
            </g>
          )
        })}
        {view.callouts.map((c, i) => {
          const x = tx(c.at[0])
          const y = ty(c.at[1])
          const ex = x + c.dir[0] * 34
          const ey = y - c.dir[1] * 34
          const right = c.dir[0] >= 0
          const lx = ex + (right ? 14 : -14)
          return (
            <g key={i} stroke={PART} fill={PART} strokeWidth={0.8} fontSize={13} fontFamily="system-ui, sans-serif">
              <circle cx={x} cy={y} r={1.8} />
              <polyline points={`${x},${y} ${ex},${ey} ${lx},${ey}`} fill="none" />
              <text x={lx + (right ? 3 : -3)} y={ey + 4} textAnchor={right ? 'start' : 'end'} stroke="#fff" strokeWidth={4} paintOrder="stroke" fontWeight={600}>
                {c.text}
              </text>
            </g>
          )
        })}
        {view.tags.map((t) => (
          <g key={t.n} fontSize={10} fontFamily="system-ui, sans-serif" fontWeight={700}>
            <circle cx={tx(t.at[0])} cy={ty(t.at[1])} r={7} fill="#fff" stroke="#c2412d" strokeWidth={1} />
            <text x={tx(t.at[0])} y={ty(t.at[1]) + 3.5} textAnchor="middle" fill="#c2412d">
              {t.n}
            </text>
          </g>
        ))}
      </svg>
      <figcaption>{view.name}</figcaption>
    </figure>
  )
}

/** Boxes set into the piece, in the piece's own axes. */
function partBoxes(group: Placed[], lang: Lang): IsoBox[] {
  const host = group[0]
  const toHost = host.built.drawing.clone().multiply(host.world.clone().invert())
  const out: IsoBox[] = []
  for (const k of group.slice(1)) {
    if (k.piece.kind !== 'box') continue
    const m = toHost.clone().multiply(boxMatrix(k))
    // the kid's joining face points back at the face it sits on: that's the axis it sticks out along
    const kid = k.piece
    const n = faceAxes(kid.openings[0]?.face ?? 'bottom', 2, 2, 2).n.transformDirection(m)
    const outAxis = [0, 1, 2].reduce((a, c) => (Math.abs(n.getComponent(c)) > Math.abs(n.getComponent(a)) ? c : a), 0)
    const e = extensionOf(
      k,
      group.find((p) => p.piece.id === kid.parentId),
    )
    const label = e ? `${extensionTitle(e.face, lang, e.out)}: ${extensionSize(e, lang)}` : `${title(kid, lang)}: ${sizeText(kid, lang)}`
    out.push({ ...boxBounds(kid, m), part: true, outAxis, label })
  }
  return out
}

const GREEN = '#1f8f4e'
const GREY = '#646d76'

/**
 * Where a box set into the piece goes: the face it sits on, drawn on its own,
 * with center lines and the gap from every edge chained across each way.
 */
function PlacementSvg({ p, lang }: { p: Placement; lang: Lang }) {
  const { g, name, closed } = p
  const W = words(lang)
  const scale = Math.min(600 / g.du, 160 / g.dv, 24)
  const fw = g.du * scale
  const fh = g.dv * scale
  const L = 62
  const T = 34
  const svgW = L + fw + 150
  const svgH = T + fh + 64
  const x = (u: number) => L + (u + g.du / 2) * scale
  const y = (v: number) => T + (g.dv / 2 - v) * scale
  const r = { x0: x(g.u - g.w / 2), x1: x(g.u + g.w / 2), y0: y(g.v + g.h / 2), y1: y(g.v - g.h / 2) }
  const color = closed ? GREY : GREEN

  // chain below: gap, box, gap
  const yb = T + fh + 20
  const hs = [
    { a: x(-g.du / 2), b: r.x0, t: g.start },
    { a: r.x0, b: r.x1, t: g.w, box: true },
    { a: r.x1, b: x(g.du / 2), t: g.end },
  ].filter((c) => c.t > 0)
  // chain at the right: gap, box, gap (labels pushed apart so small gaps stay readable)
  const xr = L + fw + 20
  const vs = [
    { a: y(-g.dv / 2), b: r.y1, t: g.low },
    { a: r.y1, b: r.y0, t: g.h, box: true },
    { a: r.y0, b: y(g.dv / 2), t: g.high },
  ].filter((c) => c.t > 0)
  const ly = vs.map((c) => (c.a + c.b) / 2 + 4)
  for (let pass = 0; pass < 20; pass++)
    for (let i = 1; i < ly.length; i++)
      if (ly[i - 1] - ly[i] < 14) {
        const push = (14 - (ly[i - 1] - ly[i])) / 2
        ly[i - 1] += push
        ly[i] -= push
      }
  return (
    <figure className="view place">
      <div className="place-row">
      <svg width={svgW} height={svgH} viewBox={`0 0 ${svgW} ${svgH}`} fontFamily="system-ui, sans-serif">
        <rect x={L} y={T} width={fw} height={fh} fill="#fff" stroke="#111" strokeWidth={1.2} />
        {p.round ? (
          <ellipse cx={(r.x0 + r.x1) / 2} cy={(r.y0 + r.y1) / 2} rx={(r.x1 - r.x0) / 2} ry={(r.y1 - r.y0) / 2} fill="#e3f3ea" stroke={color} strokeWidth={1.5} />
        ) : (
          <rect
            x={r.x0}
            y={r.y0}
            width={r.x1 - r.x0}
            height={r.y1 - r.y0}
            fill={closed ? '#eef0f2' : '#e3f3ea'}
            stroke={color}
            strokeWidth={1.5}
            strokeDasharray={closed ? '5 3' : undefined}
          />
        )}
        {p.bend && p.bend > 0 && (() => {
          const k = p.bend * scale
          const cx = (r.x0 + r.x1) / 2
          const cy = (r.y0 + r.y1) / 2
          return p.round ? (
            <ellipse cx={cx} cy={cy} rx={Math.max(1, (r.x1 - r.x0) / 2 - k)} ry={Math.max(1, (r.y1 - r.y0) / 2 - k)} fill="none" stroke="#c2412d" strokeWidth={1.3} strokeDasharray="5 3" />
          ) : (
            <g stroke="#c2412d" strokeWidth={1.3} fill="none">
              <rect x={r.x0 + k} y={r.y0 + k} width={Math.max(1, r.x1 - r.x0 - 2 * k)} height={Math.max(1, r.y1 - r.y0 - 2 * k)} strokeDasharray="5 3" />
              <line x1={r.x0} y1={r.y0} x2={r.x0 + k} y2={r.y0 + k} />
              <line x1={r.x1} y1={r.y0} x2={r.x1 - k} y2={r.y0 + k} />
              <line x1={r.x0} y1={r.y1} x2={r.x0 + k} y2={r.y1 - k} />
              <line x1={r.x1} y1={r.y1} x2={r.x1 - k} y2={r.y1 - k} />
            </g>
          )
        })()}
        {/* center lines of the face */}
        <g stroke="#9aa3ab" strokeWidth={0.7} strokeDasharray="10 3 2 3">
          <line x1={x(0)} y1={T - 12} x2={x(0)} y2={T + fh + 8} />
          <line x1={L - 12} y1={y(0)} x2={L + fw + 8} y2={y(0)} />
        </g>
        <text x={x(0)} y={T - 15} textAnchor="middle" fontSize={10} fill="#7a838b">
          {W.centerLine}
        </text>
        <text x={L - 15} y={y(0) + 3} textAnchor="end" fontSize={10} fill="#7a838b">
          {W.centerLine}
        </text>
        <g stroke={BLUE} fill={BLUE} strokeWidth={0.8} fontSize={12}>
          {hs.map((c, i) => (
            <g key={i}>
              <line x1={c.a} y1={T + fh + 3} x2={c.a} y2={yb + 5} strokeWidth={0.5} />
              <line x1={c.b} y1={T + fh + 3} x2={c.b} y2={yb + 5} strokeWidth={0.5} />
              <line x1={c.a} y1={yb} x2={c.b} y2={yb} />
              <line x1={c.a - 3} y1={yb + 3} x2={c.a + 3} y2={yb - 3} />
              <line x1={c.b - 3} y1={yb + 3} x2={c.b + 3} y2={yb - 3} />
              <text x={(c.a + c.b) / 2} y={yb + (i % 2 ? 26 : 15)} textAnchor="middle" stroke="none" fontWeight={c.box ? 700 : 500} fill={c.box ? color : BLUE}>
                {fmtIn(c.t)}
              </text>
            </g>
          ))}
          {vs.map((c, i) => (
            <g key={i}>
              <line x1={L + fw + 3} y1={c.a} x2={xr + 5} y2={c.a} strokeWidth={0.5} />
              <line x1={L + fw + 3} y1={c.b} x2={xr + 5} y2={c.b} strokeWidth={0.5} />
              <line x1={xr} y1={c.a} x2={xr} y2={c.b} />
              <line x1={xr - 3} y1={c.a + 3} x2={xr + 3} y2={c.a - 3} />
              <line x1={xr - 3} y1={c.b + 3} x2={xr + 3} y2={c.b - 3} />
              <polyline points={`${xr},${(c.a + c.b) / 2} ${xr + 12},${ly[i] - 4} ${xr + 16},${ly[i] - 4}`} fill="none" strokeWidth={0.5} />
              <text x={xr + 19} y={ly[i]} stroke="none" fontWeight={c.box ? 700 : 500} fill={c.box ? color : BLUE}>
                {fmtIn(c.t)}
              </text>
            </g>
          ))}
        </g>
      </svg>
      <SideSvg p={p} lang={lang} />
      </div>
      <figcaption>
        <strong>
          {W.whereGoes}: {name}
        </strong>
        <span>{gapText(g.start, g.end, g.startSide, g.endSide, lang)}</span>
        <span>{gapText(g.low, g.high, g.lowSide, g.highSide, lang)}</span>
        <span className="reach">{reachText(p.out, p.sink, p.face, lang)}</span>
      </figcaption>
    </figure>
  )
}

interface Placement {
  id: string
  g: EdgeGaps
  name: string
  closed: boolean
  face: Face
  /** how far it sticks out of the face, and how far it goes in */
  out: number
  sink: number
  /** the parent box's size straight through that face */
  parentDepth: number
  /** a round hole (drawn as a circle) */
  round?: boolean
  /** the installer cuts this much smaller all around and bends the metal out into the collar */
  bend?: number
}

const depthAlong = (b: Box, f: Face) => (f === 'front' || f === 'back' ? b.l : f === 'left' || f === 'right' ? b.w : b.h)

/**
 * The same spot seen from the side: the face as a line, a bit of the box
 * behind it, and the box set on it sticking out, with how far.
 */
function SideSvg({ p, lang }: { p: Placement; lang: Lang }) {
  const es = lang === 'es'
  const { g } = p
  const behind = Math.min(p.parentDepth, Math.max(2, p.out * 0.75, p.sink + 1))
  const span = behind + p.out
  const s = Math.min(150 / g.dv, 170 / Math.max(0.5, span), 24)
  const L = 26
  const T = 40
  const x0 = L + behind * s // the face
  const x = (t: number) => x0 + t * s
  const y = (v: number) => T + (g.dv / 2 - v) * s
  const W = Math.max(L + span * s + 70, 230)
  const H = T + g.dv * s + 44
  const color = p.closed ? GREY : GREEN
  const by0 = y(g.v + g.h / 2)
  const by1 = y(g.v - g.h / 2)
  const yd = Math.min(by0, y(g.dv / 2)) - 16
  const dim = (a: number, b: number, at: number, text: string, bold: boolean) => (
    <g stroke={bold ? color : BLUE} fill={bold ? color : BLUE} strokeWidth={0.8}>
      <line x1={a} y1={at} x2={b} y2={at} />
      <line x1={a - 3} y1={at + 3} x2={a + 3} y2={at - 3} />
      <line x1={b - 3} y1={at + 3} x2={b + 3} y2={at - 3} />
      <text x={(a + b) / 2} y={at - 5} textAnchor="middle" stroke="none" fontSize={13} fontWeight={bold ? 700 : 500}>
        {text}
      </text>
    </g>
  )
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} fontFamily="system-ui, sans-serif" className="side">
      {/* the box it sits on: its face, and a little of it behind (dashed where it carries on) */}
      <rect x={L} y={y(g.dv / 2)} width={behind * s} height={g.dv * s} fill="#f4f5f6" stroke="none" />
      <g stroke="#111" strokeWidth={1.2}>
        <line x1={L} y1={y(g.dv / 2)} x2={x0} y2={y(g.dv / 2)} />
        <line x1={L} y1={y(-g.dv / 2)} x2={x0} y2={y(-g.dv / 2)} />
        <line x1={x0} y1={y(g.dv / 2)} x2={x0} y2={y(-g.dv / 2)} strokeWidth={1.8} />
      </g>
      {behind < p.parentDepth && <line x1={L} y1={y(g.dv / 2)} x2={L} y2={y(-g.dv / 2)} stroke="#9aa3ab" strokeDasharray="3 3" />}
      <rect x={x(-p.sink)} y={by0} width={(p.out + p.sink) * s} height={by1 - by0} fill={p.closed ? '#eef0f2' : '#e3f3ea'} stroke={color} strokeWidth={1.5} />
      {/* extension lines up to the dimension */}
      <g stroke={color} strokeWidth={0.5}>
        <line x1={x0} y1={y(g.dv / 2) - 2} x2={x0} y2={yd - 4} />
        <line x1={x(p.out)} y1={by0 - 2} x2={x(p.out)} y2={yd - 4} />
        {p.sink > 0 && <line x1={x(-p.sink)} y1={by0 - 2} x2={x(-p.sink)} y2={yd - 4} />}
      </g>
      {dim(x0, x(p.out), yd, fmtIn(p.out), true)}
      {p.sink > 0 && dim(x(-p.sink), x0, yd, fmtIn(p.sink), false)}
      <text x={x0} y={H - 22} textAnchor="middle" fontSize={10} fill="#7a838b">
        {es ? `cara: ${sideWord(p.face, lang)}` : `${faceName(p.face).toLowerCase()} face`}
      </text>
      <text x={W / 2} y={H - 6} textAnchor="middle" fontSize={11} fill="#555">
        {es ? 'De lado: cuánto sale' : 'From the side: how far it sticks out'}
      </text>
    </svg>
  )
}

/**
 * Spacers in an opening, looking straight into it: the mouth drawn long side
 * across the page, every plate where it goes, the distances chained from the
 * edge, and the plate size written out.
 */
function SpacerSvg({ box, o, side, label, lang }: { box: Box; o: Opening; side: (f: Face) => Face; label: string; lang: Lang }) {
  const notes = spacerNotes(box, o, lang, side)
  if (!notes) return null
  const { sp } = notes
  const es = lang === 'es'
  const scale = Math.min(620 / sp.long, 90 / sp.across, 20)
  const fw = sp.long * scale
  const fh = sp.across * scale
  const L = 30
  const T = 30
  const W = L + fw + 70
  const yb = T + fh + 18
  const H = yb + 52
  const x = (t: number) => L + t * scale // t: inches from the start edge
  const stops = [0, ...sp.at.map((_, i) => sp.pitch * (i + 1)), sp.long]
  const bar = Math.max(2.5, scale * 0.06)
  return (
    <figure className="view place spacers-view">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} fontFamily="system-ui, sans-serif">
        <rect x={L} y={T} width={fw} height={fh} fill="#fff" stroke="#111" strokeWidth={1.2} />
        {stops.slice(1, -1).map((t, i) => (
          <g key={i}>
            <rect x={x(t) - bar / 2} y={T} width={bar} height={fh} fill="#1f2328" />
            <circle cx={x(t)} cy={T - 11} r={7} fill="#fff" stroke="#1f2328" strokeWidth={0.8} />
            <text x={x(t)} y={T - 7.5} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#1f2328">
              {i + 1}
            </text>
          </g>
        ))}
        <g stroke={BLUE} fill={BLUE} strokeWidth={0.8} fontSize={11.5}>
          {stops.slice(1).map((t, i) => {
            const a = x(stops[i])
            const b = x(t)
            return (
              <g key={i}>
                <line x1={a} y1={T + fh + 3} x2={a} y2={yb + 5} strokeWidth={0.5} />
                <line x1={b} y1={T + fh + 3} x2={b} y2={yb + 5} strokeWidth={0.5} />
                <line x1={a} y1={yb} x2={b} y2={yb} />
                <line x1={a - 3} y1={yb + 3} x2={a + 3} y2={yb - 3} />
                <line x1={b - 3} y1={yb + 3} x2={b + 3} y2={yb - 3} />
                <text x={(a + b) / 2} y={yb + (b - a < 44 && i % 2 ? 26 : 14)} textAnchor="middle" stroke="none">
                  {fmtIn(t - stops[i])}
                </text>
              </g>
            )
          })}
          {/* overall, under the chain */}
          <line x1={x(0)} y1={yb + 34} x2={x(sp.long)} y2={yb + 34} />
          <line x1={x(0) - 3} y1={yb + 37} x2={x(0) + 3} y2={yb + 31} />
          <line x1={x(sp.long) - 3} y1={yb + 37} x2={x(sp.long) + 3} y2={yb + 31} />
          <text x={(x(0) + x(sp.long)) / 2} y={yb + 48} textAnchor="middle" stroke="none" fontWeight={600}>
            {fmtIn(sp.long)}
          </text>
          {/* across the mouth: the plate's length */}
          <line x1={L + fw + 16} y1={T} x2={L + fw + 16} y2={T + fh} />
          <line x1={L + fw + 13} y1={T + 3} x2={L + fw + 19} y2={T - 3} />
          <line x1={L + fw + 13} y1={T + fh + 3} x2={L + fw + 19} y2={T + fh - 3} />
          <text x={L + fw + 22} y={T + fh / 2 + 4} stroke="none">
            {fmtIn(sp.across)}
          </text>
        </g>
        <text x={L} y={T - 6} fontSize={10} fill="#7a838b">
          ← {sideWord(notes.from, lang)}
        </text>
      </svg>
      <figcaption>
        <strong>
          {es ? 'Separadores' : 'Spacers'}: {label}
        </strong>
        <span>{notes.plate}</span>
        <span>{notes.spacing}</span>
        <small>{es ? 'Mirando de frente a la boca' : 'Looking straight into the opening'}</small>
      </figcaption>
    </figure>
  )
}

/**
 * A custom shape seen from the top, front at the bottom: every side with its
 * length (an angled side also with how far it runs each way), and the overall size.
 */
function OutlineSvg({ box, lang }: { box: Box; lang: Lang }) {
  const es = lang === 'es'
  const pts = simplify(outlineOf(box))
  const ws = walls({ ...box, outline: pts })
  const scale = Math.min(560 / box.w, 300 / box.l, 14)
  const L = 70
  const T = 50
  const X = (x: number) => L + (x + box.w / 2) * scale
  const Y = (z: number) => T + (z + box.l / 2) * scale
  const fw = box.w * scale
  const fh = box.l * scale
  const Wd = L + fw + 90
  const H = T + fh + 54
  return (
    <figure className="view place outline-view">
      <svg width={Wd} height={H} viewBox={`0 0 ${Wd} ${H}`} fontFamily="system-ui, sans-serif">
        <polygon points={pts.map(([x, z]) => `${X(x)},${Y(z)}`).join(' ')} fill="#f3f5f7" stroke="#111" strokeWidth={1.4} />
        {ws.map((w, i) => {
          const { len, dx, dz, angled } = wallSize(w)
          const n = wallNormal(box, w)
          const mx = (X(w.a[0]) + X(w.b[0])) / 2 + n.x * 16
          const my = (Y(w.a[1]) + Y(w.b[1])) / 2 + n.z * 16 + 4
          return (
            <g key={i} fontSize={11.5} fill={BLUE}>
              <text x={mx} y={my} textAnchor={Math.abs(n.x) > 0.7 ? (n.x > 0 ? 'start' : 'end') : 'middle'} fontWeight={600}>
                {fmtIn(len)}
              </text>
              {angled && (
                <text x={mx} y={my + 13} textAnchor={Math.abs(n.x) > 0.7 ? (n.x > 0 ? 'start' : 'end') : 'middle'} fontSize={10} fill="#4a5560">
                  {es ? `corte ${fmtIn(dx)} x ${fmtIn(dz)}` : `cut ${fmtIn(dx)} x ${fmtIn(dz)}`}
                </text>
              )}
            </g>
          )
        })}
        {pts.map(([x, z], i) => (
          <circle key={i} cx={X(x)} cy={Y(z)} r={2.2} fill="#111" />
        ))}
        <g stroke={GREY} fill={GREY} strokeWidth={0.8} fontSize={11}>
          {/* overall width, above the back */}
          <line x1={X(-box.w / 2)} y1={T - 30} x2={X(box.w / 2)} y2={T - 30} />
          <line x1={X(-box.w / 2) - 3} y1={T - 27} x2={X(-box.w / 2) + 3} y2={T - 33} />
          <line x1={X(box.w / 2) - 3} y1={T - 27} x2={X(box.w / 2) + 3} y2={T - 33} />
          <text x={L + fw / 2} y={T - 35} textAnchor="middle" stroke="none">
            {fmtIn(box.w)} {es ? 'total' : 'overall'}
          </text>
          {/* overall depth, left of it */}
          <line x1={L - 46} y1={Y(-box.l / 2)} x2={L - 46} y2={Y(box.l / 2)} />
          <line x1={L - 49} y1={Y(-box.l / 2) + 3} x2={L - 43} y2={Y(-box.l / 2) - 3} />
          <line x1={L - 49} y1={Y(box.l / 2) + 3} x2={L - 43} y2={Y(box.l / 2) - 3} />
          <text x={L - 50} y={T + fh / 2} textAnchor="middle" stroke="none" transform={`rotate(-90 ${L - 50} ${T + fh / 2})`}>
            {fmtIn(box.l)} {es ? 'total' : 'overall'}
          </text>
        </g>
        <text x={L + fw / 2} y={H - 8} textAnchor="middle" fontSize={10} fill="#7a838b">
          ↓ {sideWord('front', lang)}
        </text>
      </svg>
      <figcaption>
        <strong>{es ? 'Contorno visto desde arriba' : 'Outline from the top'}</strong>
        <span>
          {es
            ? `${pts.length} lados, ${fmtIn(box.h)} de alto. Las esquinas en ángulo dicen cuánto se corta de cada lado.`
            : `${pts.length} sides, ${fmtIn(box.h)} tall. Angled sides say how far they cut in each way.`}
        </span>
      </figcaption>
    </figure>
  )
}

/** Every opening in the piece (its collars included) that has spacers, with how to name it. */
/** A loose collar's spacers, drawn like a box opening's: the collar as a hole that deep in a box its size. */
function collarSpacers(p: Straight): { box: Box; o: Opening; side: (f: Face) => Face } | null {
  if (!p.spacers || p.profile.shape !== 'rect') return null
  const box = newBox(p.profile.w, p.profile.h + 2, p.length)
  const o: Opening = { id: 'c', face: 'front', u: 0, v: 0, profile: p.profile, collar: p.length, spacers: p.spacers, spacerWidth: p.spacerWidth }
  return { box, o, side: (f) => f }
}

/** The flange a loose collar screws on with: its end seen straight on, the flange shaded, its width called out. */
function FlangeSvg({ p, lang }: { p: Straight; lang: Lang }) {
  const es = lang === 'es'
  const f = p.flange ?? 0
  const pr = p.profile
  const [w, h] = pr.shape === 'round' ? [pr.d, pr.d] : [pr.w, pr.h]
  const ow = w + 2 * f
  const oh = h + 2 * f
  const scale = Math.min(620 / ow, 120 / oh, 20)
  const L = 30
  const T = 34
  const fw = ow * scale
  const fh = oh * scale
  const W = L + fw + 90
  const H = T + fh + 56
  const fx = f * scale
  const round = pr.shape === 'round'
  return (
    <figure className="view place">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} fontFamily="system-ui, sans-serif">
        {round ? (
          <>
            <circle cx={L + fw / 2} cy={T + fh / 2} r={fw / 2} fill="#dde2e7" stroke="#111" strokeWidth={1.2} />
            <circle cx={L + fw / 2} cy={T + fh / 2} r={(w * scale) / 2} fill="#fff" stroke="#111" strokeWidth={1.2} />
          </>
        ) : (
          <>
            <rect x={L} y={T} width={fw} height={fh} fill="#dde2e7" stroke="#111" strokeWidth={1.2} />
            <rect x={L + fx} y={T + fx} width={w * scale} height={h * scale} fill="#fff" stroke="#111" strokeWidth={1.2} />
          </>
        )}
        <g stroke={RED} fill={RED} strokeWidth={0.8} fontSize={11.5} fontWeight={700}>
          {/* the flange's width, at the left edge */}
          <line x1={L} y1={T - 12} x2={L + fx} y2={T - 12} />
          <line x1={L} y1={T - 16} x2={L} y2={T + 2} strokeWidth={0.5} />
          <line x1={L + fx} y1={T - 16} x2={L + fx} y2={T + fx} strokeWidth={0.5} />
          <text x={L + fx + 6} y={T - 8} stroke="none">
            {fmtIn(f)} {es ? 'pestaña' : 'flange'}
          </text>
        </g>
        <g stroke={BLUE} fill={BLUE} strokeWidth={0.8} fontSize={11.5}>
          <line x1={L} y1={T + fh + 16} x2={L + fw} y2={T + fh + 16} />
          <line x1={L - 3} y1={T + fh + 19} x2={L + 3} y2={T + fh + 13} />
          <line x1={L + fw - 3} y1={T + fh + 19} x2={L + fw + 3} y2={T + fh + 13} />
          <text x={L + fw / 2} y={T + fh + 32} textAnchor="middle" stroke="none">
            {fmtIn(ow)} {es ? 'por fuera de la pestaña' : 'outside the flange'}
          </text>
          <line x1={L + fw + 16} y1={T} x2={L + fw + 16} y2={T + fh} />
          <line x1={L + fw + 13} y1={T + 3} x2={L + fw + 19} y2={T - 3} />
          <line x1={L + fw + 13} y1={T + fh + 3} x2={L + fw + 19} y2={T + fh - 3} />
          <text x={L + fw + 22} y={T + fh / 2 + 4} stroke="none">
            {fmtIn(oh)}
          </text>
        </g>
      </svg>
      <figcaption>
        <strong>{es ? `Pestaña (flange): ${fmtIn(f)} alrededor` : `Flange: ${fmtIn(f)} all around`}</strong>
        <span>
          {es
            ? `Doblada a 90° hacia afuera en una punta del cuello de ${profileText(pr, lang)}. Se atornilla a la caja en la obra.`
            : `Bent out 90° at one end of the ${profileText(pr, lang)} collar. It screws to the box on site.`}
        </span>
        <small>{es ? 'Mirando el extremo con la pestaña' : 'Looking at the flanged end'}</small>
      </figcaption>
    </figure>
  )
}

function spacerOpenings(group: Placed[], lang: Lang) {
  const es = lang === 'es'
  const host = group[0].piece
  const out: { key: string; box: Box; o: Opening; side: (f: Face) => Face; label: string }[] = []
  if (host.kind === 'box')
    for (const o of host.openings) if (o.spacers) out.push({ key: o.id, box: host, o, side: (f) => f, label: `${openingLabel(host, o, lang)} · ${faceName(o.face, lang)}` })
  for (const e of extensions(group))
    for (const o of e.kid.openings)
      if (o.spacers) {
        const t = extensionTitle(e.face, lang, e.out)
        const where = o.face === e.end ? (es ? 'punta' : 'end') : faceName(e.side(o.face), lang).toLowerCase()
        out.push({ key: o.id, box: e.kid, o, side: e.side, label: `${t}, ${where}` })
      }
  return out
}

/** The extensions in this piece (boxes set into it), each with the box it comes out of. */
function extensions(group: Placed[]): Extension[] {
  const out: Extension[] = []
  for (const k of group.slice(1)) {
    const e = extensionOf(
      k,
      group.find((p) => p.piece.id === k.piece.parentId),
    )
    if (e) out.push(e)
  }
  return out
}

/** Where each extension goes, for its drawing. */
function placements(group: Placed[], lang: Lang): Placement[] {
  return extensions(group).map((e) => ({
    id: e.kid.id,
    g: e.gaps,
    name: `${extensionTitle(e.face, lang, e.out).toLowerCase()} (${extensionSize(e, lang)})`,
    closed: e.closed,
    face: e.face,
    out: e.out,
    sink: e.sink,
    parentDepth: depthAlong(e.parent, e.face),
  }))
}

/**
 * The piece's details as one piece: the hole an extension comes out of says
 * all about the extension, then the extension's own end and sides follow.
 */
function pieceRows(group: Placed[], lang: Lang): [string, string][] {
  const host = group[0].piece
  const exts = extensions(group)
  const byHole = new Map(exts.map((e) => [e.hole.id, e]))
  const joint = (o: Opening) => {
    const e = byHole.get(o.id)
    return e ? extensionJointText(e, lang) : undefined
  }
  const rows = specRows(host, lang, { joint })
  const extra = exts.flatMap((e) => extensionRows(e, gaugeOf(host), lang, joint))
  const at = rows.findIndex(([k]) => k === words(lang).gauge)
  rows.splice(at < 0 ? rows.length : at, 0, ...extra)
  return rows
}

function PieceCard({ group, lang }: { group: Placed[]; lang: Lang }) {
  const pl = group[0]
  const W = words(lang)
  const { views, iso } = useMemo(() => {
    const joints = new Map<string, boolean>()
    for (const k of group.slice(1)) if (k.piece.kind === 'box' && k.piece.parentId === pl.piece.id) joints.set(k.piece.parentPort, !!k.piece.openings[0]?.blank)
    const built = mergedBuilt(group)
    return { views: drawViews(pl.piece, built, joints, lang), iso: isoView(pl.piece, built, partBoxes(group, lang), lang, new Set(joints.keys())) }
  }, [group, pl, lang])
  const scale = Math.min(
    ...views.map((v) => Math.min(BOX_W / Math.max(1e-3, v.maxX - v.minX), BOX_H / Math.max(1e-3, v.maxY - v.minY))),
    12,
  )
  return (
    <article className="card">
      <header>
        <span className="mark big">{pl.mark}</span>
        <div>
          <h3>{title(pl.piece, lang)}</h3>
          <p>{sizeText(pl.piece, lang)}</p>
        </div>
        <div className="qty">
          {pl.piece.qty} {pl.piece.qty === 1 ? W.pc : W.pcs} · {W.gauge.toLowerCase()} {gaugeOf(pl.piece)}
        </div>
      </header>
      <IsoSvg view={iso} open={W.open} />
      {pl.piece.kind === 'box' && isShaped(pl.piece) && <OutlineSvg box={pl.piece} lang={lang} />}
      {placements(group, lang).map((p) => (
        <PlacementSvg key={p.id} p={p} lang={lang} />
      ))}
      {pl.piece.kind === 'straight' && pl.piece.flange ? <FlangeSvg p={pl.piece} lang={lang} /> : null}
      {pl.piece.kind === 'straight' && collarSpacers(pl.piece) && <SpacerSvg {...collarSpacers(pl.piece)!} label={title(pl.piece, lang)} lang={lang} />}
      {spacerOpenings(group, lang).map((s) => (
        <SpacerSvg key={s.key} box={s.box} o={s.o} side={s.side} label={s.label} lang={lang} />
      ))}
      {/* a loose collar with its flange and spacer drawings: the plain views add nothing */}
      {!(pl.piece.kind === 'straight' && (pl.piece.flange || pl.piece.spacers)) && (
        <div className="views">
          {views.map((v) => (
            <ViewSvg key={v.name} view={v} scale={scale} open={W.open} closed={W.closedFace} />
          ))}
        </div>
      )}
      <table className="spec">
        <tbody>
          {pieceRows(group, lang).map(([k, v]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  )
}

/**
 * A piece with field cuts: drawn whole with its sizes (as installed, holes and
 * all), then each cut on it.
 */
function FieldPiece({ group, cuts, placed, markOf, lang }: { group: Placed[]; cuts: FieldCut[]; placed: Map<string, Placed>; markOf: (id: string) => number | undefined; lang: Lang }) {
  const pl = group[0]
  const iso = useMemo(() => {
    const joints = new Set<string>()
    for (const k of group.slice(1)) if (k.piece.kind === 'box' && k.piece.parentId === pl.piece.id) joints.add(k.piece.parentPort)
    return isoView(pl.piece, mergedBuilt(group), partBoxes(group, lang), lang, joints)
  }, [group, pl, lang])
  const W = words(lang)
  return (
    <article className="card">
      <header>
        <span className="mark big">{markOf(pl.piece.id)}</span>
        <div>
          <h3>{title(pl.piece, lang)}</h3>
          <p>{sizeText(pl.piece, lang)}</p>
        </div>
      </header>
      <IsoSvg view={iso} open={W.open} />
      {cuts.map((c) => (
        <FieldCard key={c.opening.id} c={c} placed={placed} markOf={markOf} lang={lang} />
      ))}
    </article>
  )
}

/** One field cut: the face drawn with the hole located from its edges, and what goes in it. */
function FieldCard({ c, placed, markOf, lang }: { c: FieldCut; placed: Map<string, Placed>; markOf: (id: string) => number | undefined; lang: Lang }) {
  const W = words(lang)
  const o = c.opening
  const kid = c.loose[0] ? placed.get(c.loose[0]) : undefined
  const e = kid ? extensionOf(kid, placed.get(c.box.id)) : null
  // a hole on a box merged into the piece: its faces and edges named the way the piece's are
  const hostPl = placed.get(c.box.id)
  const asPiece = hostPl && c.box.parentId ? extensionOf(hostPl, placed.get(c.box.parentId)) : null
  const side = (f: Face) => (asPiece ? asPiece.side(f) : f)
  const gaps = edgeGaps(c.box, o)
  const g = { ...gaps, startSide: side(gaps.startSide), endSide: side(gaps.endSide), lowSide: side(gaps.lowSide), highSide: side(gaps.highSide) }
  const p: Placement = e
    ? { id: o.id, g: e.gaps, name: `${extensionTitle(e.face, lang, e.out).toLowerCase()} (${extensionSize(e, lang)})`, closed: e.closed, face: e.face, out: e.out, sink: e.sink, parentDepth: depthAlong(e.parent, e.face) }
    : { id: o.id, g, name: profileText(o.profile, lang), closed: false, face: side(o.face), out: o.collar, sink: 0, parentDepth: depthAlong(c.box, o.face), round: o.profile.shape === 'round', bend: c.by === 'flange' ? o.collar : undefined }
  const es = lang === 'es'
  // bent out of the box's own metal: the cut is smaller by the collar all around
  const cutSize =
    c.by === 'flange'
      ? o.profile.shape === 'round'
        ? `${fmtIn(Math.max(0, o.profile.d - 2 * o.collar))} ${W.round}`
        : `${fmtIn(Math.max(0, o.profile.w - 2 * o.collar))} x ${fmtIn(Math.max(0, o.profile.h - 2 * o.collar))}`
      : profileText(o.profile, lang)
  const then = c.loose.length
    ? `${W.thenSet} ${W.pieceWord.toLowerCase()} ${c.loose.map(markOf).join(', ')}`
    : c.collar
      ? `${W.thenSet} ${W.collarWord} (${W.pieceWord.toLowerCase()} ${markOf(c.collar)}) ${lang === 'es' ? 'y atornillar su pestaña a la caja' : 'and screw its flange to the box'}`
      : c.by === 'stock'
        ? `${W.thenSet} ${W.stockTakeoff} ${profileText(o.profile, lang)}`
        : c.by === 'flange'
          ? `${W.centeredOnHole}, ${o.profile.shape === 'round' ? W.snipTabs : W.snipBend} ${fmtIn(o.collar)} ${es ? `${W.toMake} de ${profileText(o.profile, lang)}` : `${W.toMake.replace('the collar', `the ${profileText(o.profile, lang)} collar`)}`}.`
          : ''
  return (
    <section className="field-cut">
      <header>
        <div>
          <h3>
            {W.cutHole} {cutSize} · {faceName(side(o.face), lang).toLowerCase()}
          </h3>
          {then && <p>{then}</p>}
        </div>
      </header>
      <PlacementSvg p={p} lang={lang} />
    </section>
  )
}

export function ShopSheet({ kind, design, placed, settings, snapshot, snapshotMarks = true, onSettings, onBack }: Props) {
  const lang: Lang = settings.lang ?? 'en'
  const W = words(lang)
  // the shop builds field-cut boxes plain; what sat in those holes ships loose
  const { design: fab, cuts } = useMemo(() => forShop(design, lang), [design, lang])
  const fabPlaced = useMemo(() => place(fab), [fab])
  const groups = useMemo(() => shopPieces(fabPlaced), [fabPlaced])
  const list = groups.map((g) => g[0])
  const markOf = (id: string) => fabPlaced.get(id)?.mark
  const fieldNotes = new Map<string, string>()
  const onSite = new Map<string, string[]>()
  for (const c of cuts) onSite.set(c.box.id, [...(onSite.get(c.box.id) ?? []), `${profileText(c.opening.profile, lang)} ${faceName(c.opening.face, lang).toLowerCase()}`])
  for (const [id, list] of onSite) fieldNotes.set(id, `${W.dontCut}: ${list.join(', ')}`)
  for (const c of cuts) {
    for (const id of c.loose) fieldNotes.set(id, `${W.shipsLoose} ${W.forPiece} ${markOf(c.box.id)}`)
    if (c.collar) {
      const fl = fmtIn(c.opening.fieldFlange ?? 1)
      fieldNotes.set(c.collar, lang === 'es' ? `Va suelto para la pieza ${markOf(c.box.id)}. Lleva pestaña de ${fl} para atornillarlo` : `Ships loose for piece ${markOf(c.box.id)}, with a ${fl} flange all around to screw it on`)
    }
  }
  // the field sheet: each piece with cuts, drawn whole as installed, its cuts under it
  const fieldGroups = useMemo(() => {
    const out: { group: Placed[]; cuts: FieldCut[] }[] = []
    for (const g of shopPieces(placed)) {
      const ids = new Set(g.map((x) => x.piece.id))
      const mine = cuts.filter((c) => ids.has(c.box.id))
      if (mine.length) out.push({ group: g, cuts: mine })
    }
    return out
  }, [placed, cuts])
  const [now] = useState(() => new Date())
  // the PDF's file name
  useEffect(() => {
    const before = document.title
    document.title = `${design.name} - ${kind === 'shop' ? W.takeoffFor : W.fieldSheet}`
    return () => {
      document.title = before
    }
  }, [design.name, kind, W])
  const today = now.toLocaleDateString(lang === 'es' ? 'es' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' })
  return (
    <div className="shop">
      <div className="shop-bar no-print">
        <button onClick={onBack}>← Back to design</button>
        <input placeholder="Your company (printed on the sheet)" value={settings.company} onChange={(e) => onSettings({ ...settings, company: e.target.value })} />
        <input placeholder="Phone" value={settings.phone} onChange={(e) => onSettings({ ...settings, phone: e.target.value })} />
        <div className="seg" role="group" aria-label="Sheet language">
          {LANGS.map((l) => (
            <button key={l.id} className={lang === l.id ? 'on' : ''} onClick={() => onSettings({ ...settings, lang: l.id })}>
              {l.name}
            </button>
          ))}
        </div>
        <button className="primary" onClick={() => window.print()}>
          Print / Save PDF
        </button>
      </div>

      <div className={`sheet ${kind}-kind${groups.length > 1 ? ' multi' : ''}`}>
        <header className="sheet-head">
          <div>
            <small className="kicker">{kind === 'shop' ? W.takeoffFor : W.fieldSheet}</small>
            <h1>{design.name}</h1>
            {design.job && <p>{design.job}</p>}
          </div>
          <div className="right">
            {settings.company && <strong>{settings.company}</strong>}
            {settings.phone && <span>{settings.phone}</span>}
            <span>{today}</span>
          </div>
        </header>

        {/* the picture shows it installed: only the field sheet gets it, so the shop builds from the drawings */}
        {kind === 'field' && snapshot ? (
          <section className="assembly">
            <img src={snapshot} alt="Assembly" />
            <p>
              {list.length > 1 && snapshotMarks ? W.marksNote : ''}
              {W.sheetNote}
            </p>
          </section>
        ) : (
          <p className="sheet-note">{W.sheetNote}</p>
        )}

        <section>
          <h2>{kind === 'shop' ? W.cutList : W.arrives}</h2>
          <table className="parts">
            <thead>
              <tr>
                <th>{W.mark}</th>
                <th>{W.piece}</th>
                <th>{W.size}</th>
                {kind === 'shop' && <th>{W.gauge}</th>}
                <th>{W.qty}</th>
                <th>{W.notes}</th>
              </tr>
            </thead>
            <tbody>
              {groups.map(([pl, ...parts]) => (
                <tr key={pl.piece.id}>
                  <td>
                    <span className="mark">{pl.mark}</span>
                  </td>
                  <td>
                    {title(pl.piece, lang)}
                    {extensions([pl, ...parts]).map((e) => (
                      <small key={e.kid.id} className="part-of">
                        + {extensionTitle(e.face, lang, e.out).toLowerCase()}: {extensionSize(e, lang)}
                        {e.closed ? ` (${W.closedOff})` : ''}
                      </small>
                    ))}
                  </td>
                  <td>{sizeText(pl.piece, lang)}</td>
                  {kind === 'shop' && <td>{gaugeOf(pl.piece)}</td>}
                  <td>{pl.piece.qty}</td>
                  <td>{[kind === 'shop' || !onSite.has(pl.piece.id) ? fieldNotes.get(pl.piece.id) : '', pl.piece.notes].filter(Boolean).join('. ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {kind === 'field' && (
          <section className="field-work">
            <h2>{W.fieldWork}</h2>
            <p>{cuts.length ? W.fieldNote : W.noFieldCuts}</p>
            {fieldGroups.map(({ group, cuts: mine }) => (
              <FieldPiece key={group[0].piece.id} group={group} cuts={mine} placed={placed} markOf={markOf} lang={lang} />
            ))}
          </section>
        )}

        {kind === 'shop' && groups.map((g) => <PieceCard key={g[0].piece.id} group={g} lang={lang} />)}
      </div>
    </div>
  )
}
