import { PARTS, dir, flipBits, spans, vis, type Frame, type HuffNode, type Lesson } from './model'

/* ============================================================
 * Huffman Coding: the moving picture.
 *
 * Everything on screen is an entity: a letter tile, a piece of the tree,
 * a bit, a code-list row. Each entity has five springs (x, y, scale,
 * opacity, gold ring). Drawing a frame only changes where the springs are
 * headed; a requestAnimationFrame loop moves them there. Velocity carries
 * over, so any step can interrupt any other without a jump, and the same
 * tile can travel between parts of the lesson: a letter flies from the
 * message into its pile, a branch label flies into the code list, a code
 * streams down into the row of bits.
 *
 * This runs outside React on purpose: dozens of attributes change every
 * frame, and a React render per animation frame would stutter. React
 * draws the page around it and hands this class the lesson and step.
 * ============================================================ */

const NS = 'http://www.w3.org/2000/svg'
export const VIEW_W = 1080
export const VIEW_H = 530
const LINE = 128
const MID = 540

type Key = 'x' | 'y' | 's' | 'o' | 'r'
const KEYS: Key[] = ['x', 'y', 's', 'o', 'r']
const STIFF: Record<Key, number> = { x: 92, y: 92, s: 190, o: 150, r: 220 }
const DAMP: Record<Key, number> = { x: 17, y: 17, s: 22, o: 24.5, r: 26 }

type Target = Partial<Record<Key, number>>
interface Leg { w: number; t: Target }
interface Spring { x: number; v: number; t: number }

interface Entity extends Record<Key, Spring> {
  id: string
  g: SVGGElement | HTMLElement
  q: Leg[]
  sig?: string
  fresh?: boolean
  gone?: boolean
  hidden?: boolean
  ring?: SVGRectElement
  txt?: SVGTextElement
  /** Entities drawn by someone else (edges, the progress marker) paint themselves. */
  paint?: (e: Entity) => void
  /** Letter copies: true once settled in their pile. */
  home?: boolean
  /** Leaves: the count shown, and where it is written. */
  count?: number
  countEl?: SVGTextElement
  /** Edges. */
  line?: SVGLineElement
  chip?: SVGGElement
  lit?: boolean
  /** Bits and decoded letters: what is written on them now. */
  shows?: string
}

interface Spot { x: number; y: number; s: number; off?: boolean }
type Layout = Record<number, Spot> & { y0: number }

/** What the page knows that the picture needs. */
export interface StageState {
  i: number
  picks: number[]
  hint: boolean
  flips: ReadonlySet<number>
  /** The question on this step is still waiting for an answer. */
  open: boolean
}

export interface SceneHandlers {
  onNode: (id: number) => void
  onBit: (k: number) => void
}

const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) => {
  const node = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  parent?.append(node)
  return node
}

/** Message tiles: one row centred in the picture, shrinking to fit long messages. */
const rowOf = (count: number) => {
  const pitch = Math.min(44, 900 / count)
  return { s: Math.min(1, pitch / 42), at: (j: number) => 560 + (j - (count - 1) / 2) * pitch }
}

export class Scene {
  private svg: SVGSVGElement
  private handlers: SceneHandlers
  private still: boolean
  private E = new Map<string, Entity>()
  private raf = 0
  private last = 0
  private gen = 0
  private layer: Record<'back' | 'tree' | 'edge' | 'node' | 'chips' | 'mid' | 'top', SVGGElement> | null = null
  private L: Lesson | null = null
  private i = -1
  private knob: Entity | null = null

  constructor(svg: SVGSVGElement, handlers: SceneHandlers, still: boolean) {
    this.svg = svg
    this.handlers = handlers
    this.still = still
  }

  /** The progress rail lives outside the SVG but moves on the same springs. */
  attachRail(rail: HTMLElement, knob: HTMLElement, fills: HTMLElement[]) {
    const e = this.make('knob', knob, {})
    e.paint = k => {
      const v = Math.max(0, Math.min(1, k.x.x))
      knob.style.transform = `translateX(${v * rail.clientWidth}px)`
      fills.forEach((f, p) => { f.style.transform = `scaleX(${Math.max(0, Math.min(1, v * PARTS.length - p))})` })
    }
    this.knob = e
  }

  progress(at: number) {
    this.to('knob', { x: at })
    this.wake()
  }

  /** Repaints the rail after a resize. */
  refresh() {
    if (this.knob) this.knob.fresh = true
    this.wake()
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.svg.replaceChildren()
    this.E.clear()
  }

  /** Draws step `state.i` of `L`, animating from whatever is on screen now. */
  show(L: Lesson, state: StageState) {
    let prev: number | undefined = this.i
    if (L !== this.L) {
      for (const [name, e] of this.E) {
        if (name === 'knob') continue
        e.gone = true
        e.q = []
        e.sig = ''
        e.o.t = 0
        e.s.t *= 0.8
      }
      this.L = L
      this.build()
      prev = undefined
    }
    this.i = state.i
    this.stage(prev, state)
    this.wake()
  }

  /** A wrong pick shakes, if motion is allowed. */
  shake(ids: number[]) {
    if (this.still) return
    for (const id of ids) {
      const e = this.E.get(this.key(`N${id}`))
      if (e) e.x.v = 650
    }
    this.wake()
  }

  /** The pieces that can answer the current question, left to right. */
  choices(): SVGGElement[] {
    return [...this.svg.querySelectorAll<SVGGElement>('.ask')].sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x)
  }

  /* ----- springs ----- */

  private key(name: string) { return `${this.gen}:${name}` }

  private make(id: string, g: SVGGElement | HTMLElement, at: Target): Entity {
    const spring = (k: Key): Spring => {
      const x = at[k] ?? (k === 's' ? 1 : 0)
      return { x, v: 0, t: x }
    }
    const e: Entity = { id, g, q: [], x: spring('x'), y: spring('y'), s: spring('s'), o: spring('o'), r: spring('r'), fresh: true }
    this.E.set(id, e)
    return e
  }

  /** Heads for `t` after `wait` ms, then for each later leg in turn. Repeating the same order changes nothing. */
  private to(id: string, t: Target, wait = 0, ...more: Leg[]) {
    const e = this.E.get(id)
    if (!e) return
    const sig = JSON.stringify([t, more])
    if (e.sig === sig) return
    e.sig = sig
    e.q = this.still ? [{ w: 0, t: Object.assign({}, t, ...more.map(m => m.t)) }] : [{ w: wait, t }, ...more]
  }

  private wake() {
    if (this.raf) return
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }

  private tick = (now: number) => {
    const dt = Math.min(0.04, (now - this.last) / 1000)
    this.last = now
    let live = false
    for (const e of this.E.values()) {
      if (e.q.length) {
        live = true
        e.q[0].w -= dt * 1000
        if (e.q[0].w <= 0) {
          const { t } = e.q.shift()!
          e.fresh = true
          for (const k of Object.keys(t) as Key[]) {
            e[k].t = t[k]!
            if (this.still && k !== 'o' && k !== 'r') { e[k].x = t[k]!; e[k].v = 0 }
          }
        }
      }
      let moving = false
      for (const k of KEYS) {
        const p = e[k]
        if (p.x === p.t && !p.v) continue
        moving = true
        for (let h = dt; h > 0; h -= 1 / 240) {
          const d = Math.min(h, 1 / 240)
          p.v += (-STIFF[k] * (p.x - p.t) - DAMP[k] * p.v) * d
          p.x += p.v * d
        }
        const eps = e.paint ? 0.0004 : k === 'x' || k === 'y' ? 0.05 : 0.002
        if (Math.abs(p.x - p.t) < eps && Math.abs(p.v) < eps * 8) { p.x = p.t; p.v = 0 }
      }
      if (moving || e.fresh) {
        e.fresh = false
        live = true
        this.paint(e)
      }
      if (e.gone && !moving && !e.q.length) {
        e.g.remove()
        this.E.delete(e.id)
      }
    }
    if (live && this.L) this.links()
    this.raf = live ? requestAnimationFrame(this.tick) : 0
  }

  private paint(e: Entity) {
    if (e.paint) return e.paint(e)
    const o = Math.max(0, Math.min(1, e.o.x))
    e.g.setAttribute('transform', `translate(${e.x.x.toFixed(2)} ${e.y.x.toFixed(2)}) scale(${Math.max(0, e.s.x).toFixed(4)})`)
    e.g.setAttribute('opacity', o.toFixed(3))
    const hidden = o < 0.01
    if (hidden !== e.hidden) {
      e.hidden = hidden
      e.g.style.display = hidden ? 'none' : ''
    }
    e.ring?.setAttribute('opacity', Math.max(0, Math.min(1, e.r.x)).toFixed(3))
  }

  /* ----- building the pieces for a lesson ----- */

  private tile(cls: string, w: number, h: number, text: string, size: number, layer: 'mid' | 'node' | 'top' = 'mid', ty = size * 0.34) {
    const g = el('g', { class: cls }, this.layer![layer])
    const ring = el('rect', { class: 'ring', x: -w / 2 - 5, y: -h / 2 - 5, width: w + 10, height: h + 10, opacity: 0 }, g)
    el('rect', { class: 'box', x: -w / 2, y: -h / 2, width: w, height: h }, g)
    const txt = el('text', { y: ty, 'font-size': size }, g)
    txt.textContent = text
    return { g, ring, txt }
  }

  private ent(name: string, made: { g: SVGGElement; ring?: SVGRectElement; txt?: SVGTextElement }, at: Target) {
    const e = this.make(this.key(name), made.g, at)
    e.ring = made.ring
    e.txt = made.txt
    return e
  }

  private build() {
    this.gen++
    const L = this.L!
    const wrap = el('g', {}, this.svg)
    const back = el('g', {}, wrap)
    const tree = el('g', {}, wrap)
    const mid = el('g', {}, wrap)
    const top = el('g', {}, wrap)
    this.layer = { back, tree, edge: el('g', {}, tree), node: el('g', {}, tree), chips: el('g', {}, tree), mid, top }
    const { chars, N, rows, bits, n, dchars } = L
    const row = rowOf(n)

    this.ent('tree', { g: tree }, { o: 0 })
    const line = el('g', {}, back)
    el('rect', { class: 'queue', x: -500, y: -3, width: 1000, height: 6 }, line)
    this.ent('line', { g: line }, { x: MID, y: LINE, o: 0 })
    const label = (name: string, text: string, x: number, y: number, cls = '') => {
      const g = el('g', { class: `lab ${cls}` }, back)
      el('text', {}, g).textContent = text
      this.ent(name, { g }, { x, y, o: 0 })
    }
    label('lQ', 'Priority queue: lightest first', 40, 94)
    label('lC', 'Codes', 806, 102)
    label('lB', 'Bits', 34, 452)
    label('c1', `${8 * n} bits`, 270, 110, 'big mid')
    label('c1b', 'Plain text', 270, 138, 'mid')
    label('c2', `${bits.length} bits`, 810, 110, 'big win mid')
    label('c2b', 'Huffman', 810, 138, 'mid')
    rows.forEach((l, j) => label(`Sm${j}`, `${vis(l.sym!)}:  ${l.w} × ${l.code.length} = ${l.w * l.code.length}`, 810, 300, 'mid sum'))
    label('SmT', `Total: ${bits.length} bits`, 810, 300, 'mid sum tot')

    dchars.forEach((_, j) => {
      const g = el('g', { class: 'slot' }, back)
      el('rect', { x: -17, y: -17, width: 34, height: 34 }, g)
      this.ent(`S${j}`, { g }, { x: row.at(j), y: 44, s: row.s, o: 0 })
    })

    for (const x of N) {
      if (x.up === undefined) continue
      const g = el('g', { class: 'e' }, this.layer.edge)
      const ln = el('line', {}, g)
      const chip = el('g', { class: `bit${x.bit ? ' one' : ''}` }, this.layer.chips)
      el('rect', { class: 'box', x: -9, y: -11, width: 18, height: 22 }, chip)
      el('text', { y: 5 }, chip).textContent = String(x.bit)
      const e = this.make(this.key(`E${x.id}`), g, { s: 0 })
      e.paint = () => {}
      e.line = ln
      e.chip = chip
    }

    chars.forEach((c, j) => {
      const x = row.at(j)
      const bin = c.charCodeAt(0).toString(2).padStart(8, '0')
      for (const half of [0, 1]) {
        const g = el('g', { class: 'raw' }, mid)
        for (let k = 0; k < 4; k++) {
          const cx = (k - 1.5) * 11
          el('rect', { x: cx - 5.5, y: -6.6, width: 11, height: 13.2 }, g)
          el('text', { x: cx, y: 3.2 }, g).textContent = bin[half * 4 + k]
        }
        this.ent(`R${'ab'[half]}${j}`, { g }, { x: MID, y: 290, s: 0.3, o: 0 })
      }
      this.ent(`C${j}`, this.tile('C', 36, 36, vis(c), 22), { x, y: 44, o: 0 })
      this.ent(`L${j}`, this.tile('L', 36, 36, vis(c), 22), { x: MID + (j - n / 2) * 20, y: -60, s: 0.6, o: 0 })
    })

    for (const x of N) {
      let made: { g: SVGGElement; ring: SVGRectElement; txt: SVGTextElement }
      let countEl: SVGTextElement | undefined
      if (x.sym !== undefined) {
        made = this.tile('leaf', 42, 50, vis(x.sym), 22, 'node', 1)
        countEl = el('text', { y: 19, 'font-size': 14 }, made.g)
      } else {
        const g = el('g', { class: 'join' }, this.layer.node)
        const turned = el('g', { transform: 'rotate(45)' }, g)
        const ring = el('rect', { class: 'ring', x: -23, y: -23, width: 46, height: 46, opacity: 0 }, turned)
        el('rect', { class: 'box', x: -18, y: -18, width: 36, height: 36 }, turned)
        const txt = el('text', { y: 6, 'font-size': 18 }, g)
        txt.textContent = String(x.w)
        made = { g, ring, txt }
      }
      const e = this.ent(`N${x.id}`, made, { x: MID, y: LINE, s: 0.3, o: 0 })
      e.countEl = countEl
      made.g.addEventListener('click', () => this.handlers.onNode(x.id))
      made.g.addEventListener('keydown', ev => {
        if ((ev.key === 'Enter' || ev.key === ' ') && made.g.classList.contains('ask')) {
          ev.preventDefault()
          ev.stopPropagation()
          this.handlers.onNode(x.id)
        }
      })
    }

    const cursor = el('g', { class: 'cursor' }, top)
    el('rect', { x: -31, y: -35, width: 62, height: 70 }, cursor)
    this.ent('cur', { g: cursor }, { x: 400, y: LINE, s: 0.5, o: 0 })

    rows.forEach((l, j) => {
      this.ent(`T${j}`, this.tile('T', 36, 36, vis(l.sym!), 22, 'top'), { x: MID, y: 200, o: 0 })
      ;[...l.code].forEach((b, k) => this.ent(`K${j}_${k}`, this.tile(`bit${b === '1' ? ' one' : ''}`, 20, 24, b, 15, 'top'), { x: MID, y: 200, o: 0 }))
    })
    ;[...bits].forEach((b, k) => {
      const e = this.ent(`B${k}`, this.tile(`bit HB${b === '1' ? ' one' : ''}`, 20, 24, b, 15, 'top'), { x: 800, y: 200, o: 0 })
      e.g.addEventListener('click', () => this.handlers.onBit(k))
      e.g.addEventListener('keydown', ev => {
        const key = (ev as KeyboardEvent).key
        if ((key === 'Enter' || key === ' ') && e.g.hasAttribute('tabindex')) {
          ev.preventDefault()
          ev.stopPropagation()
          this.handlers.onBit(k)
        }
      })
      this.ent(`D${k}`, this.tile('D', 36, 36, '', 22, 'top'), { x: 400, y: 200, o: 0 })
    })
  }

  /* ----- where things go ----- */

  /** The line and the tree share one layout: pieces stand on the line, their children hang below. */
  private place(f: Frame): Layout {
    const N = this.L!.N
    const P: Record<number, Spot> = {}
    const depth: Record<number, number> = {}
    const wide = !f.codes
    const [x0, x1] = wide ? [40, 1040] : [30, 760]
    const bottom = f.enc || f.view === 'decode' ? 415 : 490
    let x = 0
    let deep = 1
    const walk = (id: number, d: number) => {
      deep = Math.max(deep, d)
      const k = N[id].kids
      if (!k) { P[id] = { x: x + 0.5, y: 0, s: 0 }; x++ }
      else { walk(k[0], d + 1); walk(k[1], d + 1); P[id] = { x: (P[k[0]].x + P[k[1]].x) / 2, y: 0, s: 0 } }
      depth[id] = d
    }
    f.roots.forEach((r, j) => { if (j) x += 0.3; walk(r, f.drop.includes(r) ? 1 : 0) })
    const solo = f.ph === 1
    const col = Math.min(solo ? 150 : 125, (x1 - x0) / x)
    const rowH = solo ? 0 : Math.min(112, (bottom - LINE - 30) / deep)
    const s = Math.min(solo ? 1.9 : 1.45, col / 60, solo ? 9 : rowH / 60)
    const y0 = solo ? 285 : LINE + (bottom - LINE - 30 - deep * rowH) * 0.42
    for (const id of Object.keys(P).map(Number)) P[id] = { x: (x0 + x1) / 2 + (P[id].x - x / 2) * col, y: y0 + depth[id] * rowH, s }
    // Pieces not on screen yet wait where they will appear: letters at the line, joins between their children.
    const ghost = (id: number): Spot => {
      if (P[id]) return P[id]
      const k = N[id].kids
      if (!k) return (P[id] = { x: MID, y: y0, s: 0.3, off: true })
      const a = ghost(k[0])
      const b = ghost(k[1])
      return (P[id] = { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y), s: 0.2, off: true })
    }
    N.forEach(node => ghost(node.id))
    return Object.assign(P, { y0 })
  }

  /** The row of bits is anchored to its widest layout, so gaps open without the unread bits sliding about. */
  private bitSpots(breaks: Set<number>): Spot[] {
    const { own, bits } = this.L!
    const w = 22
    const gap = 9
    const full: number[] = []
    let x = 0
    for (let k = 0; k < bits.length; k++) {
      if (k && own[k] !== own[k - 1]) x += gap
      full.push(x)
      x += w
    }
    const rows = x > 960 ? 2 : 1
    const s = Math.min(1, (960 * rows * 0.94) / x)
    const split = rows > 1 ? full.findIndex((v, k) => v > x / 2 && own[k] !== own[k - 1]) : bits.length
    const out: Spot[] = []
    for (const [a, b, r] of [[0, split, 0], [split, bits.length, 1]]) {
      if (a >= b) continue
      const width = full[b - 1] + w - full[a]
      const left = 560 - (width * s) / 2
      let cx = 0
      for (let k = a; k < b; k++) {
        if (k > a && breaks.has(k)) cx += gap
        out[k] = { x: left + (cx + w / 2) * s, y: rows > 1 ? 466 + r * 34 : 484, s }
        cx += w
      }
    }
    return out
  }

  /** Pieces that change places in the line lift off, travel and drop in, lightest first; the ones they pass dim. */
  private sortMoves(pf: Frame | undefined, f: Frame, P: Layout) {
    const out = new Map<number, { wait: number; lift: number } | { stay: true }>()
    if (!pf || ![1, 2, PARTS.length - 1].includes(f.ph)) return out
    const common = f.roots.filter(r => pf.roots.includes(r))
    if (common.length < 2) return out
    // The pieces that keep their order are the longest run already in order; everyone else moves.
    const was = common.map(r => pf.roots.indexOf(r))
    const best = was.map(() => 1)
    const back = was.map(() => -1)
    for (let a = 0; a < was.length; a++) for (let b = 0; b < a; b++) if (was[b] < was[a] && best[b] + 1 > best[a]) { best[a] = best[b] + 1; back[a] = b }
    const keep = new Set<number>()
    for (let a = best.indexOf(Math.max(...best)); a >= 0; a = back[a]) keep.add(common[a])
    const movers = common.filter(r => !keep.has(r))
    if (!movers.length) return out
    const N = this.L!.N
    const sub = (r: number): number[] => (N[r].kids ? [r, ...N[r].kids!.flatMap(sub)] : [r])
    const stagger = Math.min(90, 500 / movers.length)
    movers.sort((a, b) => f.roots.indexOf(a) - f.roots.indexOf(b)).forEach((r, k) => {
      const lift = Math.max(30, Math.min(52 * P[r].s + 22, P.y0 - 80))
      sub(r).forEach(id => out.set(id, { wait: k * stagger, lift }))
    })
    common.filter(r => keep.has(r)).forEach(r => sub(r).forEach(id => out.set(id, { stay: true })))
    return out
  }

  /** Edges, branch labels and counts follow whatever the springs are doing right now. */
  private links() {
    const L = this.L!
    const f = L.F[this.i]
    if (!f) return
    for (const n of L.N) {
      if (n.up === undefined) continue
      const e = this.E.get(this.key(`E${n.id}`))
      const a = this.E.get(this.key(`N${n.up}`))
      const b = this.E.get(this.key(`N${n.id}`))
      if (!e || !a || !b || !e.line || !e.chip) continue
      const o = Math.max(0, Math.min(a.o.x, b.o.x, 1))
      const grow = e.s.x
      const x2 = a.x.x + (b.x.x - a.x.x) * grow
      const y2 = a.y.x + (b.y.x - a.y.x) * grow
      const hide = o < 0.01 || grow < 0.01
      e.g.style.display = e.chip.style.display = hide ? 'none' : ''
      if (hide) continue
      e.g.setAttribute('opacity', String(o))
      e.chip.setAttribute('opacity', String(o))
      e.line.setAttribute('x1', String(a.x.x))
      e.line.setAttribute('y1', String(a.y.x))
      e.line.setAttribute('x2', String(x2))
      e.line.setAttribute('y2', String(y2))
      e.line.setAttribute('stroke-width', String(2.5 + 7 * Math.max(0, e.r.x)))
      if (!f.path.includes(n.id) && e.r.x < 0.2) e.lit = false
      e.line.style.stroke = e.lit ? (n.bit ? 'var(--hf-one)' : 'var(--hf-zero)') : ''
      // The label sits in the middle of the visible gap between the two pieces.
      const len = Math.hypot(x2 - a.x.x, y2 - a.y.x) || 1
      const t = Math.max(0.2, Math.min(0.8, (26 * a.s.x / len + 1 - 27 * b.s.x / len) / 2))
      e.chip.setAttribute('transform', `translate(${a.x.x + (x2 - a.x.x) * t} ${a.y.x + (y2 - a.y.x) * t}) scale(${Math.max(0, grow * Math.min(a.s.x, b.s.x) * 0.9)})`)
    }
    // A leaf's count goes up as its copies land on it.
    for (const l of L.leaves) {
      const e = this.E.get(this.key(`N${l.id}`))
      if (!e?.countEl) continue
      let c = 0
      for (const j of l.at) {
        const copy = this.E.get(this.key(`C${j}`))
        if (copy?.home && Math.hypot(copy.x.x - e.x.x, copy.y.x - e.y.x) < 34) c++
      }
      if (l.id < f.known - 1 || f.ph > 1) c = l.w
      if (e.count !== c) {
        e.count = c
        e.countEl.textContent = c ? String(c) : ''
      }
    }
  }

  private stage(prev: number | undefined, st: StageState) {
    const L = this.L!
    const f = L.F[st.i]
    const pf = prev === undefined ? undefined : L.F[prev]
    const { N, rows, bits, own, n, dn } = L
    const P = this.place(f)
    const v = f.view
    const fwd = !!pf && st.i === prev! + 1
    const hook = v === 'hook' || v === 'idea'
    const ask = st.open
    const set = (name: string, t: Target, wait = 0, ...more: Leg[]) => this.to(this.key(name), t, wait, ...more)
    const get = (name: string) => this.E.get(this.key(name))!

    const flipped = flipBits(bits, st.flips)
    const read = spans(L, flipped)
    const play = v === 'play'
    const out = play ? read.found.map(x => x.sym) : L.dchars
    const msg = rowOf(n)
    const decRow = rowOf(Math.max(dn, play ? out.length : 0))
    const big = Math.min(86, 980 / n)
    const bs = Math.min(1.7, big / 48)
    const cmp = v === 'compare'
    const dcd = v === 'decode' || play
    const treeO = cmp || hook ? 0 : f.ph === 4 ? 0.3 : 1
    const listO = cmp ? 0 : dcd ? 0.35 : 1
    const lineOn = (f.ph === 1 && f.j === f.of - 1) || f.ph === 2 || (f.ph === PARTS.length - 1 && !dcd)

    set('tree', { o: treeO })
    set('line', { y: P.y0, o: lineOn ? 1 : 0 })
    set('lQ', { y: P.y0 - (f.ph === 1 ? 86 : 62), o: lineOn ? 1 : 0 })
    set('lC', { o: f.codes ? listO : 0 })
    set('lB', { o: f.enc && !cmp ? 1 : 0 })

    /* the size comparison: plain bits on the left, Huffman bits and their sums on the right */
    const plainRows = Math.ceil(n / 2)
    const cs = Math.min(2.4, 330 / (13.2 * plainRows))
    const cw = 11 * cs
    const ch = 13.2 * cs
    const top = 165
    const sumY = top + Math.ceil(bits.length / 16) * ch + 36
    const two = L.m > 5
    const half = Math.ceil(L.m / 2)
    for (const k of ['c1', 'c1b', 'c2', 'c2b']) set(k, { o: cmp ? 1 : 0 }, cmp ? 350 : 0)
    rows.forEach((_, j) => {
      const c = two && j >= half ? 1 : 0
      set(`Sm${j}`, { x: two ? 712 + c * 196 : 810, y: sumY + (c ? j - half : j) * 24, o: cmp ? 1 : 0 }, cmp ? 1000 + j * 110 : 0)
    })
    set('SmT', { x: 810, y: sumY + (two ? half : L.m) * 24 + 8, o: cmp ? 1 : 0 }, cmp ? 1100 + L.m * 110 : 0)

    /* the message, its plain bits, and the copies that fly into the piles */
    L.chars.forEach((c, j) => {
      const leaf = N[L.by[c]]
      const has = leaf.id < f.known
      const pos = hook ? { x: MID + (j - (n - 1) / 2) * big, y: 190, s: bs } : { x: msg.at(j), y: 44, s: msg.s }
      get(`L${j}`).g.classList.toggle('on', has && !hook)
      set(`L${j}`, { ...pos, o: dcd || cmp ? 0 : f.ph === 2 || f.ph === 3 || f.ph === PARTS.length - 1 ? 0.3 : 1, r: f.rings.includes(j) ? 1 : 0 }, prev === undefined ? j * 35 : 0)
      const fewer = v === 'idea' && leaf.w > 1 && leaf.w > L.minW
      const hid = { x: pos.x, y: 60, s: 0.25, o: 0 }
      const ra = cmp ? { x: 270 - 8 * cw + ((j & 1) * 8 + 2) * cw, y: top + (j >> 1) * ch + ch / 2, s: cs, o: 1 } : hook ? { x: pos.x, y: 290 - 6.6 * bs, s: bs, o: 1 } : hid
      const rb = cmp ? { ...ra, x: ra.x + 4 * cw } : hook ? { x: pos.x, y: 290 + 6.6 * bs + (fewer ? 36 : 0), s: bs, o: fewer ? 0 : 1 } : hid
      const wait = cmp ? j * 22 : prev === undefined ? 250 + j * 35 : 0
      set(`Ra${j}`, ra, wait)
      set(`Rb${j}`, rb, wait + (fewer ? 120 : 0))
      const copy = get(`C${j}`)
      const was = copy.home
      copy.home = has && !hook
      const at = copy.home ? { x: P[leaf.id].x, y: P[leaf.id].y, s: P[leaf.id].s * 0.8 } : pos
      if (was !== copy.home && was !== undefined && prev !== undefined && Math.abs(st.i - prev) === 1 && !this.still) {
        copy.o.x = copy.o.t = 0
        copy.sig = ''
        this.to(copy.id, { ...at, o: 1 }, leaf.at.indexOf(j) * 95, { w: 330, t: { o: 0 } })
      } else set(`C${j}`, { ...at, o: 0 })
    })

    /* the line and the tree */
    const moves = fwd ? this.sortMoves(pf, f, P) : new Map()
    for (const x of N) {
      const p = P[x.id]
      const e = get(`N${x.id}`)
      const leaf = x.sym !== undefined
      const on = !hook && !p.off && (!leaf || x.id < f.known)
      const first = leaf && !on ? { x: hook ? MID + (x.at[0] - (n - 1) / 2) * big : msg.at(x.at[0]), y: hook ? 190 : 44 } : p
      const can = ask && (f.ask === 'merge' ? f.roots.includes(x.id) : N[f.from!].kids!.includes(x.id))
      const answered = !!f.ask && !ask && f.expect!.includes(x.id)
      const picked = st.picks.includes(x.id)
      const r = picked || answered || (!ask && f.hot.includes(x.id)) ? 1 : ask && st.hint && f.expect!.includes(x.id) ? 0.75 : 0
      const target = { x: on ? p.x : first.x, y: on ? p.y + (picked ? 16 : 0) : first.y, s: on ? p.s * (cmp ? 0.7 : 1) : 0.3, o: on ? 1 : 0, r }
      const mv = moves.get(x.id)
      if (mv && on && !this.still && 'stay' in mv) {
        // Stays in line: dims while others pass, slides along a beat later.
        e.sig = ''
        e.x.t = e.x.x
        e.q = [{ w: 0, t: { y: target.y, o: 0.45, r } }, { w: 150, t: { x: target.x } }, { w: 760, t: { o: 1 } }]
      } else if (mv && on && !this.still) {
        e.g.parentNode!.append(e.g)
        this.to(e.id, { y: e.y.t - mv.lift, r }, 0, { w: 130 + mv.wait, t: { x: target.x } }, { w: 260, t: target })
      } else set(`N${x.id}`, target, leaf && f.ph === 1 && f.hot.includes(x.id) && fwd ? 140 : 0)
      e.g.classList.toggle('ask', can)
      if (can) {
        const side = N[x.up ?? x.id].kids?.[0] === x.id ? '0' : '1'
        e.g.setAttribute('tabindex', '0')
        e.g.setAttribute('role', 'button')
        e.g.setAttribute('aria-label', f.ask === 'bit' ? `${dir(side)}, ${side}` : `${leaf ? `${vis(x.sym!)}, ` : ''}weight ${x.w}`)
      } else for (const a of ['tabindex', 'role', 'aria-label']) e.g.removeAttribute(a)
      if (x.up !== undefined) {
        const edge = get(`E${x.id}`)
        const k = f.path.indexOf(x.id)
        if (k >= 0) edge.lit = true
        // Reading a code: the path lights from the top, one branch at a time.
        if (k >= 0 && fwd && f.ph === 3 && f.now !== undefined && f.now !== pf!.now) {
          edge.sig = ''
          this.to(edge.id, { s: 1, r: 0 }, 0, { w: k * 150 + 80, t: { r: 1 } })
        } else set(`E${x.id}`, { s: P[x.up].off ? 0 : 1, r: k >= 0 ? 1 : 0 })
      }
    }

    /* the code list: letter, then its bits, each flying from its branch */
    const rp = Math.min(44, 300 / L.m)
    const ts = Math.min(0.95, rp / 42)
    const cwb = Math.min(22 * Math.min(1, rp / 30), 200 / rows[rows.length - 1].code.length)
    const spot = (j: number, k: number) => ({ x: 872 + k * cwb, y: 134 + j * rp, s: cwb / 22 })
    rows.forEach((l, j) => {
      const on = j < f.codes
      const p = P[l.id]
      const now = f.now === l.id
      const trace = f.ph === 3 && now && fwd && pf!.now !== l.id
      const o = f.ph === 4 && !now ? listO * 0.6 : listO
      set(`T${j}`, on ? { x: 824, y: 134 + j * rp, s: ts, o, r: now && f.ph === 4 ? 1 : 0 } : { x: p.x, y: p.y, s: p.s * 0.8, o: 0, r: 0 }, trace ? l.path.length * 150 + 220 : 0)
      l.path.forEach((c, k) => {
        const a = P[N[c].up!]
        const b = P[c]
        set(`K${j}_${k}`, on ? { ...spot(j, k), o } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, s: p.s * 0.9, o: 0 }, trace ? k * 150 + 170 : 0)
      })
    })

    /* the bits; while decoding a gap opens only after the tree finds a letter */
    const breaks = new Set<number>()
    if (play) {
      read.found.forEach(x => { if (x.s) breaks.add(x.s) })
      if (read.left > 0) breaks.add(read.left)
    } else if (dcd) {
      for (const x of L.spans) if (x.s && own[x.s - 1] < f.dec) breaks.add(x.s)
    } else L.spans.forEach(x => { if (x.s) breaks.add(x.s) })
    const spots = this.bitSpots(breaks)
    const nth: Record<number, number> = {}
    ;[...bits].forEach((_, k) => {
      const c = own[k]
      const j = rows.indexOf(N[L.by[L.dchars[c]]])
      nth[c] = (nth[c] ?? -1) + 1
      const e = get(`B${k}`)
      const cur = v === 'decode' && k === (f.ask === 'bit' ? f.bit : f.bit - 1)
      const t = cmp ? { x: 810 - 8 * cw + ((k % 16) + 0.5) * cw, y: top + (k >> 4) * ch + ch / 2, s: cw / 20, o: 1, r: 0 }
        : c < f.enc ? { ...spots[k], y: spots[k].y - (cur ? 9 : 0), o: v === 'decode' && k < f.bit && !cur ? 0.28 : play && read.left >= 0 && k >= read.left ? 0.35 : 1, r: cur || st.flips.has(k) ? 1 : 0 }
          : { ...spot(Math.max(0, j), nth[c]), o: 0, r: 0 }
      if (play && fwd && !this.still) {
        e.sig = ''
        this.to(e.id, { ...t, y: t.y - 13 }, k * 16, { w: 110, t })
      } else set(`B${k}`, t, cmp ? 250 + k * 14 : f.ph === 4 && fwd && c === f.enc - 1 ? nth[c] * 85 : 0)
      if (e.shows !== flipped[k]) {
        e.shows = flipped[k]
        e.txt!.textContent = flipped[k]
        e.g.classList.toggle('one', flipped[k] === '1')
      }
      if (play) {
        e.g.setAttribute('tabindex', '0')
        e.g.setAttribute('role', 'button')
        e.g.setAttribute('aria-label', `Bit ${k + 1} of ${bits.length}: ${flipped[k]}. Press to flip.`)
      } else for (const a of ['tabindex', 'role', 'aria-label']) e.g.removeAttribute(a)

      const d = get(`D${k}`)
      const found = play ? read.found[k] : null
      const sym = out[k]
      const shown = dcd && k < (play ? out.length : f.dec)
      if (sym !== undefined) {
        if (d.shows !== sym) {
          d.shows = sym
          d.txt!.textContent = vis(sym)
        }
        d.g.classList.toggle('wrong', !!found && !L.spans.some(o => o.s === found.s && o.e === found.e && o.sym === found.sym))
      }
      const from: HuffNode = N[L.by[sym ?? L.dchars[0]]]
      const lp = P[from.id]
      set(`D${k}`, shown ? { x: decRow.at(k), y: 44, s: decRow.s, o: 1 } : { x: lp.x, y: lp.y, s: lp.s, o: 0 }, shown && !play && fwd ? 220 : 0)
    })
    for (let j = 0; j < dn; j++) set(`S${j}`, { x: decRow.at(j), y: 44, s: decRow.s, o: dcd ? 1 : 0 })

    /* the decoding cursor goes back to the top after each letter */
    if (v === 'decode' && f.cur !== null) {
      const p = P[f.cur]
      const t = { x: p.x, y: p.y, s: p.s, o: 1 }
      if (fwd && pf!.cur !== null && N[pf!.cur].sym !== undefined && f.cur !== pf!.cur) this.to(this.key('cur'), { x: P[L.root].x, y: P[L.root].y, o: 1 }, 0, { w: 190, t })
      else set('cur', t)
    } else set('cur', { o: 0 })
    this.svg.classList.toggle('flip', play)
  }
}
