import type { Extension } from './extension'
import { isShaped, outlineOf, simplify } from './outline'
import type { Box, Cap, Design, Elbow, Face, Opening, Piece, Profile, Straight, Transition } from './types'
import { layout, spacerLayout } from './boxedit'
import { bendAxis, boxBends } from './geometry'
import { faceWord, fromSide, sideWord, words, type Lang } from './i18n'
import { fmt, fmtIn } from './units'

export const uid = () => Math.random().toString(36).slice(2, 10)

const base = () => ({
  id: uid(),
  parentId: null as string | null,
  parentPort: 'out',
  roll: 0,
  orient: 'forward' as const,
  pos: [0, 0, 0] as [number, number, number],
  gauge: null as number | null,
  qty: 1,
  name: '',
  notes: '',
})

export const rect = (w: number, h: number): Profile => ({ shape: 'rect', w, h })
export const round = (d: number): Profile => ({ shape: 'round', d })

export function sameProfile(a: Profile, b: Profile): boolean {
  const eq = (x: number, y: number) => Math.abs(x - y) < 1 / 32
  if (a.shape === 'round' && b.shape === 'round') return eq(a.d, b.d)
  if (a.shape === 'rect' && b.shape === 'rect') return eq(a.w, b.w) && eq(a.h, b.h)
  return false
}

export function profileText(p: Profile, lang: Lang = 'en'): string {
  return p.shape === 'round' ? `${fmt(p.d)}" ${words(lang).round}` : `${fmt(p.w)} x ${fmt(p.h)}`
}

/** Largest dimension of a profile. */
const big = (p: Profile) => (p.shape === 'round' ? p.d : Math.max(p.w, p.h))

/** Round duct with about the same friction as a rect size (ASHRAE equivalent diameter), next whole inch up. */
export function roundFor(p: Profile): Profile {
  if (p.shape === 'round') return p
  const de = (1.3 * Math.pow(p.w * p.h, 0.625)) / Math.pow(p.w + p.h, 0.25)
  return round(Math.max(4, Math.ceil(de - 0.05)))
}

/** Rect size with about the same area as a round size: 8" high, width to the next even inch. */
export function rectFor(p: Profile): Profile {
  if (p.shape === 'rect') return p
  const h = Math.min(8, p.d)
  const w = Math.max(h, Math.ceil((Math.PI * p.d * p.d) / 4 / h / 2) * 2)
  return rect(w, h)
}

/**
 * Starting gauge by the largest side or diameter, in the range residential
 * low-pressure shops run. Always shown as "default" and changeable per piece.
 */
export function defaultGauge(p: Piece): number {
  let size = 0
  let isRound = false
  switch (p.kind) {
    case 'straight':
    case 'elbow':
    case 'cap':
      size = big(p.profile)
      isRound = p.profile.shape === 'round'
      break
    case 'transition':
      size = Math.max(big(p.from), big(p.to))
      isRound = p.from.shape === 'round' && p.to.shape === 'round'
      break
    case 'box':
      // a panel flexes across its short way, so the gauge goes by the widest span across a
      // panel: the middle size. A 12 x 4 run 64" long is 12" duct (26 ga), not 64".
      size = [p.w, p.h, p.l].sort((a, b) => a - b)[1]
      break
  }
  if (isRound) return size <= 14 ? 26 : size <= 24 ? 24 : size <= 36 ? 22 : 20
  // 26 ga is the residential standard; heavier only for big pieces
  return size <= 30 ? 26 : size <= 54 ? 24 : size <= 84 ? 22 : 20
}

export const gaugeOf = (p: Piece) => p.gauge ?? defaultGauge(p)

export function inletProfile(p: Piece): Profile {
  switch (p.kind) {
    case 'straight':
    case 'elbow':
    case 'cap':
      return p.profile
    case 'transition':
      return p.from
    case 'box': {
      const o = p.openings[0]
      if (!o?.full) return o?.profile ?? rect(p.w, p.h)
      const [du, dv] = faceSize(p, o.face)
      return rect(du, dv)
    }
  }
}

/** Point a piece's inlet at a new size (used when it's attached to a port). */
export function setInlet(p: Piece, prof: Profile): Piece {
  switch (p.kind) {
    case 'straight':
    case 'elbow':
    case 'cap':
      return { ...p, profile: prof }
    case 'transition':
      return { ...p, from: prof }
    case 'box': {
      const [first, ...rest] = p.openings
      if (first.full && prof.shape === 'rect') {
        const f = first.face
        if (f === 'front' || f === 'back') return { ...p, w: prof.w, h: prof.h }
        if (f === 'left' || f === 'right') return { ...p, l: prof.w, h: prof.h }
        return { ...p, w: prof.w, l: prof.h }
      }
      const next: Box = { ...p, openings: [{ ...first, full: false, collar: first.collar || 2, profile: prof }, ...rest] }
      // Too big for the face: keep the box as it is (a transition goes in between).
      return openingFits(next, next.openings[0]) ? next : p
    }
  }
}

/** Holes numbered 1, 2, 3 in order. A hung box's inlet and whole open faces aren't numbered. */
export function openingNumber(b: Box, id: string): number {
  let n = 0
  for (const [i, o] of b.openings.entries()) {
    if (o.full || (b.parentId && i === 0)) continue
    n++
    if (o.id === id) return n
  }
  return 0
}

export function openingLabel(b: Box, o: Opening, lang: Lang = 'en'): string {
  const es = lang === 'es'
  if (b.parentId && b.openings[0]?.id === o.id) return o.full ? (es ? 'Cara que une' : 'Joining face') : es ? 'Entrada' : 'Inlet'
  if (o.full) return es ? 'Cara abierta' : 'Open face'
  return `${es ? 'Abertura' : 'Opening'} ${openingNumber(b, o.id)}`
}

/** Set a whole face open or closed. Opening it drops the holes that were on it. */
export function setFaceOpen(b: Box, face: Opening['face'], open: boolean): Box {
  if (b.parentId && b.openings[0]?.face === face) return b
  if (open) {
    if (b.openings.some((o) => o.face === face && o.full)) return b
    return { ...b, openings: [...b.openings.filter((o) => o.face !== face), opening({ face, u: 0, v: 0, profile: rect(1, 1), collar: 0, full: true })] }
  }
  return { ...b, openings: b.openings.filter((o) => !(o.face === face && o.full)) }
}

/** The opening sits inside its face with at least 1/2" of metal around it. */
export function openingFits(b: Box, o: Opening): boolean {
  if (o.full) return true
  const [du, dv] = faceSize(b, o.face)
  const [w, h] = o.profile.shape === 'round' ? [o.profile.d, o.profile.d] : [o.profile.w, o.profile.h]
  return Math.abs(o.u) + w / 2 <= du / 2 - 0.5 && Math.abs(o.v) + h / 2 <= dv / 2 - 0.5
}

function faceSize(b: Box, f: Opening['face']): [number, number] {
  if (f === 'front' || f === 'back') return [b.w, b.h]
  if (f === 'left' || f === 'right') return [b.l, b.h]
  return [b.w, b.l]
}

// ---------- piece factories ----------

export function newStraight(profile: Profile): Straight {
  return { ...base(), kind: 'straight', profile, length: profile.shape === 'round' ? 60 : 48 }
}

export function newTransition(from: Profile, to?: Profile): Transition {
  const t = to ?? (from.shape === 'rect' ? roundFor(from) : rectFor(from))
  const len = Math.max(8, Math.ceil(Math.abs(big(from) - big(t)) * 1.2))
  return { ...base(), kind: 'transition', from, to: t, length: len, offsetX: 0, offsetY: 0 }
}

export function newElbow(profile: Profile): Elbow {
  return {
    ...base(),
    kind: 'elbow',
    profile,
    angle: 90,
    radius: profile.shape === 'round' ? profile.d : 4,
    turn: 'up',
    gores: profile.shape === 'round' ? 4 : 0,
  }
}

export function newCap(profile: Profile): Cap {
  return { ...base(), kind: 'cap', profile }
}

export const opening = (o: Omit<Opening, 'id'>): Opening => ({ id: uid(), ...o })

/** A plain closed box: width x height x depth. Openings get added on its faces. */
export function newBox(w: number, h: number, l: number): Box {
  return { ...base(), kind: 'box', w, h, l, openings: [] }
}

/** Supply plenum that sits on a unit: open bottom, one round takeoff. */
export function newPlenum(): Box {
  return {
    ...base(),
    kind: 'box',
    name: 'Supply plenum',
    orient: 'up',
    w: 20.25,
    h: 24,
    l: 24.25,
    openings: [
      opening({ face: 'bottom', u: 0, v: 0, profile: rect(20.25, 24.25), collar: 0, full: true }),
      opening({ face: 'right', u: 0, v: 4, profile: round(10), collar: 2 }),
    ],
  }
}

/** Plenum for a linear slot diffuser: round inlet on top, slot along the bottom. */
export function newSlotPlenum(): Box {
  return {
    ...base(),
    kind: 'box',
    name: 'Slot diffuser plenum',
    orient: 'down',
    w: 48,
    h: 8,
    l: 6,
    openings: [
      opening({ face: 'top', u: 0, v: 0, profile: round(6), collar: 2 }),
      opening({ face: 'bottom', u: 0, v: 0, profile: rect(46, 1), collar: 1 }),
    ],
  }
}

/** Register boot: round collar in, rect register face out. */
export function newBoot(from: Profile = round(6)): Transition {
  return { ...newTransition(from, rect(10, 4)), name: 'Register boot', length: 8 }
}

export function newDesign(): Design {
  return { version: 1, id: uid(), name: 'Untitled design', job: '', pieces: [], updatedAt: new Date().toISOString() }
}

/** A made-up example: one custom supply plenum. */
export function exampleDesign(): Design {
  const d = newDesign()
  d.name = 'Example: custom supply plenum'
  const b: Box = {
    ...newBox(84, 24, 36),
    name: 'Supply plenum',
    pos: [0, 12, 0],
    openings: [
      opening({ face: 'bottom', u: -24, v: 0, profile: rect(20, 24), collar: 1 }),
      opening({ face: 'front', u: 6, v: 0, profile: round(10), collar: 2 }),
      opening({ face: 'front', u: 24, v: 0, profile: round(10), collar: 2 }),
      opening({ face: 'right', u: 0, v: 0, profile: rect(14, 10), collar: 2 }),
    ],
  }
  d.pieces = [b]
  return d
}

// ---------- text for lists and shop sheets ----------

const kindNames: Record<Lang, Record<Piece['kind'], string>> = {
  en: { straight: 'Duct', transition: 'Transition', elbow: 'Elbow', box: 'Box / plenum', cap: 'End cap' },
  es: { straight: 'Ducto', transition: 'Transición', elbow: 'Codo', box: 'Caja / pleno', cap: 'Tapa' },
}

/** Names the app gives boxes, and what they read as on a Spanish sheet. */
const ES_NAMES: Record<string, string> = {
  'supply plenum': 'Pleno de suministro',
  'return plenum': 'Pleno de retorno',
  plenum: 'Pleno',
  'slot diffuser plenum': 'Pleno para difusor lineal',
  'register boot': 'Bota de rejilla',
  collar: 'Cuello',
  box: 'Caja',
}

export function title(p: Piece, lang: Lang = 'en'): string {
  const es = lang === 'es'
  if (p.name) {
    // the app's own names for a box set into another ("Box on front", then "Extension on front", now "Collar on front")
    const on = p.name.match(/^(?:box|extension|collar) on (?:the )?(.+)$/i)
    const f = on && (Object.keys(faceNamesEn) as Face[]).find((k) => faceNamesEn[k].toLowerCase() === on[1].toLowerCase())
    // a box set into another sticks out its height (less what sinks in)
    if (f) return extensionTitle(f, lang, p.kind === 'box' ? p.h - (p.sink ?? 0) : 0)
    if (!es) return p.name
    return ES_NAMES[p.name.toLowerCase()] ?? p.name
  }
  switch (p.kind) {
    case 'straight':
      return p.profile.shape === 'round' ? (es ? 'Ducto redondo' : 'Round duct') : es ? 'Ducto rectangular' : 'Rect duct'
    case 'transition': {
      const a = p.from.shape
      const b = p.to.shape
      if (a !== b) return a === 'rect' ? (es ? 'Cuadrado a redondo' : 'Square to round') : es ? 'Redondo a cuadrado' : 'Round to square'
      if (p.offsetX || p.offsetY) return es ? 'Transición con desvío' : 'Offset transition'
      return a === 'round' ? (es ? 'Reducción redonda' : 'Round reducer') : es ? 'Transición rectangular' : 'Rect transition'
    }
    case 'elbow':
      return es ? `Codo de ${fmt(p.angle)}°` : `${fmt(p.angle)}° elbow`
    default:
      return kindNames[lang][p.kind]
  }
}

export function sizeText(p: Piece, lang: Lang = 'en'): string {
  const w = words(lang)
  const es = lang === 'es'
  switch (p.kind) {
    case 'straight':
      return es ? `${profileText(p.profile, lang)} x ${fmtIn(p.length)} de largo` : `${profileText(p.profile)} x ${fmtIn(p.length)} long`
    case 'transition':
      return `${profileText(p.from, lang)} ${es ? 'a' : 'to'} ${profileText(p.to, lang)}`
    case 'elbow':
      return profileText(p.profile, lang)
    case 'box': {
      const size = `${fmt(p.w)} ${w.wShort} x ${fmt(p.h)} ${w.hShort} x ${fmt(p.l)} ${w.dShort}`
      return isShaped(p) ? `${size} ${es ? 'total, forma especial' : 'overall, custom shape'}` : size
    }
    case 'cap':
      return profileText(p.profile, lang)
  }
}

const faceNamesEn = { front: 'Front', back: 'Back', left: 'Left side', right: 'Right side', top: 'Top', bottom: 'Bottom' }
export const faceName = (f: keyof typeof faceNamesEn, lang: Lang = 'en') => faceWord(f, lang)

/** One direction of where a box sits, in plain words: centered, flush, or the two gaps. */
export function gapText(a: number, b: number, sa: Face, sb: Face, lang: Lang = 'en'): string {
  const es = lang === 'es'
  const A = fromSide(sa, lang)
  const B = fromSide(sb, lang)
  if (a === 0 && b === 0) return es ? `Al ras ${A} y ${B} (de orilla a orilla)` : `Flush with ${A} and ${B} (edge to edge)`
  if (a === b) return es ? `CENTRADA: ${fmtIn(a)} ${A} y ${fmtIn(b)} ${B}` : `CENTERED: ${fmtIn(a)} from ${A} and ${fmtIn(b)} from ${B}`
  const one = (x: number, side: string) => (x === 0 ? (es ? `al ras ${side}` : `flush with ${side}`) : es ? `${fmtIn(x)} ${side}` : `${fmtIn(x)} from ${side}`)
  return `${one(a, A)}, ${one(b, B)}`
}

/** "Sticks out 4" from the front" / "Sale 4" del frente", and how far it goes in. */
export function reachText(out: number, sink: number, face: Face, lang: Lang = 'en'): string {
  const es = lang === 'es'
  const base = es ? `Sale ${fmtIn(out)} ${fromSide(face, lang)}` : `Sticks out ${fmtIn(out)} from ${fromSide(face, lang)}`
  if (!sink) return base
  return es ? `${base} y se mete ${fmtIn(sink)} adentro` : `${base}, and goes ${fmtIn(sink)} in`
}

/**
 * What the shop needs to know about one opening: size, collar or flange,
 * where it sits, spacers. side: how to name the box's sides (an extension
 * names them the way the piece it comes out of does).
 */
export function openingText(p: Box, o: Opening, lang: Lang = 'en', side: (f: Face) => Face = (f) => f): string {
  const es = lang === 'es'
  const pt = (x: Profile) => profileText(x, lang)
        const join = !!p.parentId && o.id === p.openings[0]?.id && !!o.full
        const dir = o.flangeDir ?? (join ? 'out' : 'in')
        const sits = join
          ? p.sink
            ? es
              ? ', se engancha bajo la lámina de la caja de abajo'
              : ', hooks under the skin of the box below'
            : es
              ? ', se asienta sobre la caja de abajo'
              : ', sits on top of the box below'
          : ''
        const flange = o.flange
          ? es
            ? `, pestaña de ${fmtIn(o.flange)} doblada hacia ${dir === 'in' ? 'adentro' : 'afuera'}${sits}`
            : `, ${fmtIn(o.flange)} flange turned ${dir}${sits}`
          : ''
        const collar = o.collar ? (es ? `, cuello de ${fmtIn(o.collar)}` : `, ${fmtIn(o.collar)} collar`) : ''
        const what = o.blank
          ? o.full
            ? es
              ? 'cerrada: se asienta sobre la caja de abajo, sin abertura entre las dos'
              : 'closed: sits on the box below, no opening between them'
            : es
              ? `${pt(o.profile)} marca de la caja que va aquí, NO se corta`
              : `${pt(o.profile)} footprint of the box that sits here, NOT cut`
          : o.full
            ? `${es ? 'cara completa abierta' : 'whole face open'}${collar}${flange}`
            : `${pt(o.profile)}${collar || (es ? ', sin cuello' : ', no collar')}`
        const at = layout(p, o)
        const where = o.full
          ? ''
          : es
            ? `; centro a ${fmtIn(at.across)} ${fromSide(side(at.acrossSide), lang)}, ${fmtIn(at.up)} ${fromSide(side(at.upSide), lang)}`
            : `; center ${fmtIn(at.across)} from ${sideWord(side(at.acrossSide))}, ${fmtIn(at.up)} from ${sideWord(side(at.upSide))}`
        const sp = spacerLayout(p, o)
        const spacers = sp
          ? es
            ? `; ${sp.n} separador${sp.n > 1 ? 'es' : ''} ${sp.inCollar ? 'en el cuello' : 'por dentro'}: placas planas de ${fmtIn(sp.across)} x ${fmtIn(sp.strap)} paradas de canto entre los lados largos, a ${fmtIn(sp.pitch)} de centro a centro`
            : `; ${sp.n} spacer${sp.n > 1 ? 's' : ''} ${sp.inCollar ? 'in the collar' : 'inside'}: flat ${fmtIn(sp.across)} x ${fmtIn(sp.strap)} plates set on edge between the long sides, ${fmtIn(sp.pitch)} on center`
          : ''
        return `${what}${where}${spacers}`
}

const ES_ON: Record<Face, string> = {
  front: 'en el frente',
  back: 'atrás',
  left: 'en el lado izquierdo',
  right: 'en el lado derecho',
  top: 'arriba',
  bottom: 'abajo',
}

/** Past this far out a box set into another is a leg of the piece, not a collar. */
export const COLLAR_MAX = 6

/** "Collar on the front" / "Cuello en el frente"; past 6" out "Extension on the front" / "Extensión en el frente" */
export function extensionTitle(f: Face, lang: Lang = 'en', out = 0): string {
  const long = out > COLLAR_MAX
  if (lang === 'es') return `${long ? 'Extensión' : 'Cuello'} ${ES_ON[f]}`
  return `${long ? 'Extension' : 'Collar'} on the ${faceNamesEn[f].toLowerCase()}`
}

/** "80 x 1, sticks out 4"" / "80 x 1, sale 4"" */
export function extensionSize(e: Extension, lang: Lang = 'en'): string {
  const es = lang === 'es'
  const sink = e.sink ? (es ? ` (se mete ${fmtIn(e.sink)})` : ` (goes ${fmtIn(e.sink)} in)`) : ''
  return `${fmt(e.across)} x ${fmt(e.up)}, ${es ? 'sale' : 'sticks out'} ${fmtIn(e.out)}${sink}`
}

/** The row for the hole a collar comes out of: the whole collar, in one line. */
export function extensionJointText(e: Extension, lang: Lang = 'en'): string {
  const es = lang === 'es'
  const g = e.gaps
  const size = `${fmt(e.across)} x ${fmt(e.up)}`
  const head = e.closed
    ? es
      ? `${size} NO se corta (solo marca dónde va el cuello). Cuello cerrado hacia la pieza`
      : `${size} NOT cut (only marks where the collar goes). Collar closed off from the piece`
    : es
      ? `${size} se corta, con cuello hacia afuera`
      : `${size} cut through, with a collar out of it`
  return `${head}: ${reachText(e.out, e.sink, e.face, lang).replace(/^./, (c) => c.toLowerCase())}. ${gapText(g.start, g.end, g.startSide, g.endSide, lang)}. ${gapText(g.low, g.high, g.lowSide, g.highSide, lang)}.`
}

/** The extension's own details: its end, its sides, anything cut in it, named the way the piece's are. */
export function extensionRows(e: Extension, hostGauge: number, lang: Lang = 'en', joint?: (o: Opening) => string | undefined): [string, string][] {
  const es = lang === 'es'
  const W = words(lang)
  const k = e.kid
  const name = extensionTitle(e.face, lang, e.out)
  const rows: [string, string][] = []
  const label = (o: Opening) =>
    o.face === e.end ? (es ? `${name}: punta` : `${name}: end`) : `${name}: ${faceName(e.side(o.face), lang).toLowerCase()}`
  for (const o of k.openings.slice(1)) {
    const n = openingNumber(k, o.id)
    const what = o.full ? '' : `${es ? 'abertura' : 'opening'} ${n}, `
    rows.push([label(o), `${what}${joint?.(o) ?? openingText(k, o, lang, e.side)}`])
  }
  if (!k.openings.some((o) => o.face === e.end && o.full && !o.blank)) rows.push([es ? `${name}: punta` : `${name}: end`, es ? 'cerrada' : 'closed'])
  if (gaugeOf(k) !== hostGauge) rows.push([`${name}: ${W.gauge.toLowerCase()}`, `${gaugeOf(k)} ${W.ga}`])
  if (k.radius) rows.push([`${name}: ${es ? 'dobleces' : 'bends'}`, es ? `radio interior de ${fmtIn(k.radius)}` : `${fmtIn(k.radius)} inside radius`])
  if (k.notes) rows.push([`${name}: ${W.notes.toLowerCase()}`, k.notes])
  return rows
}

/**
 * The spacers in one opening, for their own drawing: where the row of them
 * starts (the side the first one is measured from) and the words under it.
 */
export function spacerNotes(b: Box, o: Opening, lang: Lang = 'en', side: (f: Face) => Face = (f) => f) {
  const sp = spacerLayout(b, o)
  if (!sp) return null
  const es = lang === 'es'
  const at = layout(b, o)
  const from = side(sp.alongU ? at.acrossSide : at.upSide)
  const pcs = es ? `${sp.n} ${sp.n === 1 ? 'pza' : 'pzas'}` : `${sp.n} pc${sp.n === 1 ? '' : 's'}`
  // as long as the collar: it runs the whole way
  const full = sp.inCollar && sp.strap >= o.collar - 1e-6
  return {
    sp,
    from,
    plate: es
      ? `${pcs}: placa plana de ${fmtIn(sp.across)} x ${fmtIn(sp.strap)}, parada de canto, de lado largo a lado largo, ${full ? 'todo el largo del cuello' : `${fmtIn(sp.strap)} hacia adentro desde la boca${sp.inCollar ? ' del cuello' : ''}`}`
      : `${pcs}: flat ${fmtIn(sp.across)} x ${fmtIn(sp.strap)} plate, set on edge from long side to long side, ${full ? 'the full length of the collar' : `${fmtIn(sp.strap)} in from the ${sp.inCollar ? "collar's open end" : 'mouth'}`}`,
    spacing: es
      ? `A ${fmtIn(sp.pitch)} de centro a centro; el primero a ${fmtIn(sp.pitch)} ${fromSide(from, lang)}`
      : `${fmtIn(sp.pitch)} on center; the first one ${fmtIn(sp.pitch)} from ${fromSide(from, lang)}`,
  }
}

/** Every number the shop needs, as label/value rows. */
export function specRows(p: Piece, lang: Lang = 'en', opts: { joint?: (o: Opening) => string | undefined } = {}): [string, string][] {
  const es = lang === 'es'
  const W = words(lang)
  const pt = (x: Profile) => profileText(x, lang)
  const rows: [string, string][] = []
  switch (p.kind) {
    case 'straight':
      rows.push([W.size, pt(p.profile)], [es ? 'Largo' : 'Length', fmtIn(p.length)])
      if (p.flange)
        rows.push([
          es ? 'Pestaña' : 'Flange',
          es
            ? `${fmtIn(p.flange)} alrededor de un extremo, doblada hacia afuera a 90°, para atornillarla a la caja (va en dos piezas: la caja sale sin el hueco)`
            : `${fmtIn(p.flange)} all around one end, bent out 90°, to screw it to the box (two pieces: the box ships without the hole)`,
        ])
      if ((p.spacers ?? 0) > 0 && p.profile.shape === 'rect') {
        const n = Math.round(p.spacers!)
        const long = Math.max(p.profile.w, p.profile.h)
        const across = Math.min(p.profile.w, p.profile.h)
        const strap = Math.min(p.length, Math.max(0.25, p.spacerWidth ?? 1))
        rows.push([
          es ? 'Separadores' : 'Spacers',
          es
            ? `${n}: placas planas de ${fmtIn(across)} x ${fmtIn(strap)} paradas de canto entre los lados largos, al ras del extremo abierto, a ${fmtIn(long / (n + 1))} de centro a centro`
            : `${n}: flat ${fmtIn(across)} x ${fmtIn(strap)} plates on edge between the long sides, flush with the open end, ${fmtIn(long / (n + 1))} on center`,
        ])
      }
      break
    case 'transition':
      rows.push([es ? 'Entrada' : 'Inlet', pt(p.from)], [es ? 'Salida' : 'Outlet', pt(p.to)], [es ? 'Largo (cara a cara)' : 'Length (face to face)', fmtIn(p.length)])
      if (p.offsetX)
        rows.push([
          es ? 'Desvío de lado' : 'Offset across',
          `${fmtIn(Math.abs(p.offsetX))} ${p.offsetX > 0 ? (es ? 'a la izquierda' : 'left') : es ? 'a la derecha' : 'right'}`,
        ])
      if (p.offsetY)
        rows.push([es ? 'Desvío arriba/abajo' : 'Offset up/down', `${fmtIn(Math.abs(p.offsetY))} ${p.offsetY > 0 ? (es ? 'arriba' : 'up') : es ? 'abajo' : 'down'}`])
      if (!p.offsetX && !p.offsetY) rows.push([es ? 'Desvío' : 'Offset', es ? 'ninguno (concéntrico)' : 'none (concentric)'])
      break
    case 'elbow':
      rows.push([W.size, pt(p.profile)], [es ? 'Ángulo' : 'Angle', `${fmt(p.angle)}°`])
      if (p.profile.shape === 'round') {
        rows.push(
          [es ? 'Radio al centro' : 'Centerline radius', fmtIn(p.radius)],
          [es ? 'Construcción' : 'Construction', p.gores >= 2 ? (es ? `${p.gores} secciones` : `${p.gores}-piece gored`) : es ? 'liso' : 'smooth'],
        )
      } else {
        const across = p.turn === 'up' || p.turn === 'down' ? p.profile.h : p.profile.w
        rows.push(
          [es ? 'Radio de garganta' : 'Throat radius', fmtIn(p.radius)],
          [es ? 'Radio de talón' : 'Heel radius', fmtIn(p.radius + across)],
          [es ? 'Ancho de mejilla' : 'Cheek width', fmtIn(across)],
        )
      }
      break
    case 'box':
      rows.push([W.width, fmtIn(p.w)], [W.height, fmtIn(p.h)], [W.depth, fmtIn(p.l)])
      if (isShaped(p)) {
        const n = simplify(outlineOf(p)).length
        rows.push([es ? 'Forma' : 'Shape', es ? `Especial, ${n} lados: ver el contorno visto desde arriba (ancho y fondo son la medida total)` : `Custom, ${n} sides: see the outline from the top (width and depth are the overall size)`])
      }
      p.openings.forEach((o) => {
        rows.push([`${openingLabel(p, o, lang)} · ${faceName(o.face, lang)}`, opts.joint?.(o) ?? openingText(p, o, lang)])
      })
      const closed = (['front', 'back', 'left', 'right', 'top', 'bottom'] as const).filter((f) => !p.openings.some((o) => o.face === f && o.full && !o.blank))
      const holes = p.openings.some((o) => !o.full)
      rows.push([
        holes ? (es ? 'Caras cerradas (con aberturas como dice arriba)' : 'Closed faces (holes as listed)') : es ? 'Caras cerradas' : 'Closed faces',
        closed.length ? closed.map((f) => faceName(f, lang)).join(', ') : es ? 'ninguna' : 'none',
      ])
      if (p.sink) rows.push([es ? 'Se mete en la caja de abajo' : 'Sinks into the box below', fmtIn(p.sink)])
      if (p.radius) {
        const n = boxBends(p)
        const axis = bendAxis(p)
        const along = (es ? { w: 'el ancho', h: 'el alto', l: 'el fondo' } : { w: 'the width', h: 'the height', l: 'the depth' })[axis]
        rows.push([
          es ? 'Dobleces' : 'Bends',
          es ? `radio interior de ${fmtIn(n.r)}, los dobleces corren a lo largo de ${along}; puntas en escuadra` : `${fmtIn(n.r)} inside radius, bends run along ${along}; ends square`,
        ])
      }
      break
    case 'cap':
      rows.push([W.size, pt(p.profile)])
      break
  }
  rows.push([W.gauge, `${gaugeOf(p)} ${W.ga}${p.gauge == null ? W.gaDefault : ''}`])
  if (p.qty !== 1) rows.push([W.quantity, String(p.qty)])
  if (p.notes) rows.push([W.notes, p.notes])
  return rows
}
