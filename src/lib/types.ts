// Sizes are inches. A piece's air enters at its inlet (port "in") and leaves
// through its outlets. Pieces join outlet-to-inlet.

export type Profile = { shape: 'rect'; w: number; h: number } | { shape: 'round'; d: number }

/** Faces of a box, in the box's own axes: width X, height Y, length Z. */
export type Face = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom'

export interface Opening {
  id: string
  face: Face
  /** Offset of the opening's center from the face center, along the face's width axis. */
  u: number
  /** Offset along the face's height axis. */
  v: number
  profile: Profile
  /** Collar (neck) length sticking out of the face. 0 = just a hole. */
  collar: number
  /** The whole face is open (the box sits on a unit or another duct). */
  full?: boolean
  /**
   * Marked but not cut. On a box: where another box sits on a solid face.
   * On a box's joining face: that face stays closed.
   */
  blank?: boolean
  /** Open face only: a flat flange around the opening, this wide. 0 or missing = none. */
  flange?: number
  /** Which way the flange goes: in over the opening (a lip) or out past the box (to fasten to something). */
  flangeDir?: 'in' | 'out'
  /** How many spacers inside the opening so thin metal doesn't bow; spread evenly. 0 or missing = none. */
  spacers?: number
  /** How far each spacer goes into the box from the opening (it stands on edge, along the air). Default 1". */
  spacerWidth?: number
  /**
   * Cut in the field: the design shows it as installed, but the shop builds the box plain. A box set in it
   * ships loose as its own piece. Its collar: the shop makes it loose, the installer brings a stock takeoff,
   * or the installer cuts the box open smaller and bends the metal out into the collar (`fieldCollar`).
   */
  field?: boolean
  fieldCollar?: 'shop' | 'stock' | 'flange'
  /** A collar the shop makes loose: the flange around it that screws to the box. Default 1". */
  fieldFlange?: number
  /** Older saves: true = a stock takeoff. */
  stockCollar?: boolean
}

export type Turn = 'up' | 'down' | 'left' | 'right'

/** Which way the first piece of a run points its air. */
export type Orient = 'forward' | 'up' | 'down' | 'side'

interface Base {
  id: string
  /** null: placed on its own (start of a run). */
  parentId: string | null
  /** Port key on the parent: "out", or an opening id on a box. */
  parentPort: string
  /** Turn the piece on its joint, degrees (0, 90, 180, 270). */
  roll: number
  /** How far the piece pushes into the one it joins (a box set down into another box). */
  sink?: number
  /** Only for pieces with no parent. */
  orient: Orient
  pos: [number, number, number]
  /** null: the default for the size. */
  gauge: number | null
  qty: number
  name: string
  notes: string
}

export interface Straight extends Base {
  kind: 'straight'
  profile: Profile
  length: number
  /** A flange bent out all around the inlet end, to screw it onto a box (a collar made as its own piece). */
  flange?: number
  /** Spacers across a rect one, flush with the outlet end (a collar's spacers). */
  spacers?: number
  spacerWidth?: number
}

export interface Transition extends Base {
  kind: 'transition'
  from: Profile
  to: Profile
  length: number
  /** Outlet center offset from the inlet center, across (X) and up (Y). */
  offsetX: number
  offsetY: number
}

export interface Elbow extends Base {
  kind: 'elbow'
  profile: Profile
  angle: number
  /** Rect: throat (inside) radius. Round: centerline radius. */
  radius: number
  turn: Turn
  /** Round only: number of gores (pieces). 0 = smooth. */
  gores: number
}

export interface Box extends Base {
  kind: 'box'
  w: number
  h: number
  l: number
  /** openings[0] is where the air comes in. */
  openings: Opening[]
  /** Inside radius of the brake bends (0 or unset: sharp corners). */
  radius?: number
  /** Which way the bends run: along the width, height or depth. Unset: the longest side. */
  bendAlong?: 'w' | 'h' | 'l'
  /**
   * Custom shape seen from the top: corners [x, z] in box axes, centered on the box
   * (w and l are its overall size). Missing = a plain rectangle.
   */
  outline?: [number, number][]
}

export interface Cap extends Base {
  kind: 'cap'
  profile: Profile
}

export type Piece = Straight | Transition | Elbow | Box | Cap
export type Kind = Piece['kind']

export interface Design {
  version: 1
  id: string
  name: string
  /** Free text: job name or address, shown on the shop sheet (a project's name and address win). */
  job: string
  /** The project this design belongs to; missing = not in a project. */
  projectId?: string
  pieces: Piece[]
  updatedAt: string
}

/** A job: any number of designs live in it. */
export interface Project {
  version: 1
  id: string
  name: string
  address: string
  notes: string
  updatedAt: string
}

export interface Settings {
  /** Printed at the top of the shop sheet. */
  company: string
  phone: string
  /** Language of the shop sheet. Missing = English. */
  lang?: 'en' | 'es'
}
