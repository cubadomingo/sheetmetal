// Words printed on the shop sheet, in English and Spanish. The design screens
// stay in English; the sheet that goes to the shop can be either.
import type { Face } from './types'

export type Lang = 'en' | 'es'

export const LANGS: { id: Lang; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'es', name: 'Español' },
]

const FACE: Record<Lang, Record<Face, string>> = {
  en: { front: 'Front', back: 'Back', left: 'Left side', right: 'Right side', top: 'Top', bottom: 'Bottom' },
  es: { front: 'Frente', back: 'Atrás', left: 'Lado izquierdo', right: 'Lado derecho', top: 'Arriba', bottom: 'Abajo' },
}

/** "Right side" / "Lado derecho" */
export const faceWord = (f: Face, lang: Lang = 'en') => FACE[lang][f]
/** Lower case, for the middle of a sentence. */
export const sideWord = (f: Face, lang: Lang = 'en') => FACE[lang][f].toLowerCase()

const FROM: Record<Lang, Record<Face, string>> = {
  en: { front: 'the front', back: 'the back', left: 'the left side', right: 'the right side', top: 'the top', bottom: 'the bottom' },
  es: { front: 'del frente', back: 'de atrás', left: 'del lado izquierdo', right: 'del lado derecho', top: 'de arriba', bottom: 'de abajo' },
}
/** For "3" from the bottom" / "a 3" de abajo". */
export const fromSide = (f: Face, lang: Lang = 'en') => FROM[lang][f]

/** Fixed words on the sheet. */
export const WORDS = {
  en: {
    round: 'round',
    width: 'Width',
    height: 'Height',
    depth: 'Depth',
    wShort: 'W',
    hShort: 'H',
    dShort: 'D',
    gauge: 'Gauge',
    ga: 'ga',
    gaDefault: ' (default)',
    quantity: 'Quantity',
    notes: 'Notes',
    pc: 'pc',
    pcs: 'pcs',
    open: 'OPEN',
    closedFace: 'CLOSED',
    iso: 'Isometric (seen from front, right and above)',
    viewFront: 'Front',
    viewRight: 'Right side',
    viewTop: 'Top',
    viewBack: 'Back (seen from behind)',
    viewLeft: 'Left side',
    viewBottom: 'Bottom (seen from below)',
    viewSide: 'Side (air flows left to right)',
    viewTopAir: 'Top (air flows left to right)',
    viewEnd: 'End (looking upstream)',
    cutList: 'Cut list',
    mark: 'Mark',
    piece: 'Piece',
    size: 'Size',
    qty: 'Qty',
    openThrough: 'open through',
    closedOff: 'closed off',
    sheetNote: 'All sizes are inside (air side) dimensions in inches. Red dimensions locate each opening\u2019s center from the edges of its face.',
    marksNote: 'Numbers on the picture match the piece marks below. ',
    picture: 'Picture',
    drawings: 'Drawings',
    details: 'Details',
    takeoffFor: 'Shop takeoff',
    whereGoes: 'Where it goes',
    centerLine: 'center',
    fieldWork: 'Field work',
    fieldNote: 'The shop builds these pieces without the openings below. On site, cut each one where shown and set what goes in it.',
    fieldCutNote: 'Field cut: see Field work',
    shipsLoose: 'Ships loose',
    forPiece: 'for piece',
    cutHole: 'Cut',
    thenSet: 'then set',
    stockTakeoff: 'a stock takeoff',
    collarWord: 'the collar',
    pieceWord: 'Piece',
    fieldSheet: 'Field sheet',
    dontCut: "Don't cut (cut on site)",
    arrives: 'What comes from the shop',
    noFieldCuts: 'No field cuts in this design.',
    centeredOnHole: 'centered on the opening',
    snipBend: 'snip the corners and bend the metal out',
    snipTabs: 'snip tabs about every inch and bend them out',
    toMake: 'to make the collar',
  },
  es: {
    round: 'redondo',
    width: 'Ancho',
    height: 'Alto',
    depth: 'Fondo',
    wShort: 'ancho',
    hShort: 'alto',
    dShort: 'fondo',
    gauge: 'Calibre',
    ga: 'cal.',
    gaDefault: ' (normal)',
    quantity: 'Cantidad',
    notes: 'Notas',
    pc: 'pza',
    pcs: 'pzas',
    open: 'ABIERTO',
    closedFace: 'CERRADO',
    iso: 'Isométrico (visto de frente, lado derecho y arriba)',
    viewFront: 'Frente',
    viewRight: 'Lado derecho',
    viewTop: 'Arriba',
    viewBack: 'Atrás (visto por detrás)',
    viewLeft: 'Lado izquierdo',
    viewBottom: 'Abajo (visto por debajo)',
    viewSide: 'Lado (el aire va de izquierda a derecha)',
    viewTopAir: 'Arriba (el aire va de izquierda a derecha)',
    viewEnd: 'Punta (mirando contra el aire)',
    cutList: 'Lista de piezas',
    mark: 'Marca',
    piece: 'Pieza',
    size: 'Medida',
    qty: 'Cant.',
    openThrough: 'abierta por dentro',
    closedOff: 'cerrada',
    sheetNote:
      'Todas las medidas son por dentro (lado del aire), en pulgadas. Las medidas en rojo ubican el centro de cada abertura desde las orillas de su cara.',
    marksNote: 'Los números en la foto son las marcas de las piezas de abajo. ',
    picture: 'Foto',
    drawings: 'Dibujos',
    details: 'Detalles',
    takeoffFor: 'Hoja para el taller',
    whereGoes: 'Dónde va',
    centerLine: 'centro',
    fieldWork: 'Trabajo en obra',
    fieldNote: 'El taller hace estas piezas sin las aberturas de abajo. En obra, corten cada una donde se indica y pongan lo que va en ella.',
    fieldCutNote: 'Corte en obra: ver Trabajo en obra',
    shipsLoose: 'Va suelto',
    forPiece: 'para la pieza',
    cutHole: 'Cortar',
    thenSet: 'y poner',
    stockTakeoff: 'un takeoff comprado',
    collarWord: 'el cuello',
    pieceWord: 'Pieza',
    fieldSheet: 'Hoja de obra',
    dontCut: 'No cortar (se corta en obra)',
    arrives: 'Lo que llega del taller',
    noFieldCuts: 'Este diseño no tiene cortes en obra.',
    centeredOnHole: 'centrado en la abertura',
    snipBend: 'cortar las esquinas y doblar la lámina hacia afuera',
    snipTabs: 'hacer cortes como cada pulgada y doblar las pestañas hacia afuera',
    toMake: 'para hacer el cuello',
  },
} satisfies Record<Lang, Record<string, string>>

export type Words = (typeof WORDS)['en']
export const words = (lang: Lang = 'en'): Words => WORDS[lang]
