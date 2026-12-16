import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { PARTS, PRACTICE, PRACTICE_PART, PRESETS, checkMessage, dir, flipReport, lesson, type Frame, type Lesson } from './model'
import { Scene, VIEW_H, VIEW_W } from './scene'
import { blip, stepSound } from './sound'

/* ============================================================
 * Huffman Coding: a guided lesson in one moving picture.
 *
 * One sentence says what just happened and why; the main button names
 * the next move ("Count A", "Join them", "Put it back in line"). The
 * lesson shows a move, repeats it, then hands it to the student: one
 * merge and one decoded letter are theirs, and the practice round at the
 * end has them build a tree and decode a secret word alone.
 *
 * The rail at the top is the progress bar and a scrubber: drag or click
 * it to jump to any part. Back, the arrow keys and Start over work at any
 * point, and every animation can be interrupted.
 *
 * model.ts builds the lesson (pure, tested), scene.ts draws it on
 * springs, sound.ts makes the optional clicks. Look: the ArrayList
 * visualizer's light page and red frame; .hf-* rules in secondary.css.
 * ============================================================ */

interface Say { cap: string; why: string; warn?: boolean }
interface Fx { n: number; kind: 'step' | 'pick' | 'wrong' | 'flip' | 'unflip'; ids?: number[] }

interface Session {
  L: Lesson
  i: number
  /** The student's own message, kept while they practise. */
  main: string
  /** Which practice word comes up. */
  pk: number
  picks: number[]
  solved: ReadonlySet<number>
  shown: ReadonlySet<number>
  missed: ReadonlySet<number>
  miss: number
  hint: boolean
  say: Say | null
  flips: ReadonlySet<number>
  playing: boolean
  /** Sounds and shakes to play, as a counter so each one fires once. */
  fx: Fx
}

const EMPTY: ReadonlySet<number> = new Set()
const plus = (set: ReadonlySet<number>, k: number) => new Set(set).add(k)
const minus = (set: ReadonlySet<number>, k: number) => {
  const next = new Set(set)
  next.delete(k)
  return next
}

/** "Play the rest" waits long enough to read each caption, except the quick beats of encoding and decoding. */
const QUICK: Record<number, number> = { 4: 640, 5: 560 }
const beat = (f: Frame) => QUICK[f.ph] ?? Math.max(2600, `${f.cap} ${f.why}`.split(/\s+/).length * 260)

const frame = (s: Session) => s.L.F[s.i]
const isOpen = (s: Session) => !!frame(s).ask && !s.solved.has(s.i) && !s.shown.has(s.i)

function start(L: Lesson, main: string, pk: number, fx: Fx): Session {
  return { L, i: 0, main, pk, picks: [], solved: EMPTY, shown: EMPTY, missed: EMPTY, miss: 0, hint: false, say: null, flips: EMPTY, playing: false, fx }
}

function move(s: Session, k: number, keepSay = false): Session {
  const i = Math.max(0, Math.min(s.L.F.length - 1, k))
  return {
    ...s, i, picks: [], hint: false, miss: 0,
    say: keepSay ? s.say : null,
    flips: s.L.F[i].view === 'play' ? s.flips : EMPTY,
    fx: Math.abs(i - s.i) === 1 ? { n: s.fx.n + 1, kind: 'step' } : s.fx,
  }
}

const step = (s: Session, k: number) => ({ ...move(s, k), playing: false })

/** Playing carries on to the end of the part, and stops before a question or a big moment. */
function carryOn(s: Session, part: number): Session {
  const g = frame(s)
  const on = g.ph === part && g.j < g.of - 1 && !isOpen(s) && g.view !== 'compare' && !(part === 5 && g.j === g.of - 2)
  return { ...s, playing: on }
}

function practise(s: Session, k: number): Session {
  const pk = k % PRACTICE.length
  const [word, secret] = PRACTICE[pk]
  return start(lesson(word, secret), s.main, pk, s.fx)
}

function next(s: Session): Session {
  if (isOpen(s)) return s
  if (s.i < s.L.F.length - 1) return step(s, s.i + 1)
  return practise(s, s.L.practice ? s.pk + 1 : s.pk)
}

function restart(s: Session): Session {
  if (s.L.practice) return start(lesson(s.main), s.main, s.pk, s.fx)
  return { ...step(s, 0), solved: EMPTY, shown: EMPTY, missed: EMPTY }
}

/** The link under the main button: Show me, Try it again, Undo the flips, Pause, or Play the rest. */
function second(s: Session): Session {
  const f = frame(s)
  if (isOpen(s)) return { ...s, shown: plus(s.shown, s.i), say: null }
  if (f.ask && (s.solved.has(s.i) || s.shown.has(s.i))) return { ...s, solved: minus(s.solved, s.i), shown: minus(s.shown, s.i), say: null, miss: 0, hint: false }
  if (s.flips.size) return { ...s, flips: EMPTY, say: null }
  if (s.playing) return { ...s, playing: false }
  return carryOn(move(s, s.i + 1), f.ph)
}

function answer(s: Session, id: number): Session {
  if (!isOpen(s)) return s
  const f = frame(s)
  const N = s.L.N
  const can = f.ask === 'merge' ? f.roots.includes(id) : N[f.from!].kids!.includes(id)
  if (!can) {
    return {
      ...s,
      say: f.ask === 'merge'
        ? { warn: true, cap: `${N[id].name} is already joined.`, why: 'Pick from the pieces standing on the line.' }
        : { warn: true, cap: `Start from the gold box: ${f.want} means ${dir(f.want!)}.`, why: 'Click one of the two pieces just below it.' },
    }
  }
  let picks = [id]
  if (f.ask === 'merge') {
    if (s.picks.includes(id)) return { ...s, picks: [], say: null }
    picks = [...s.picks, id]
    if (picks.length < 2) return { ...s, picks, say: { cap: `You picked ${N[id].w}. Now pick one more.`, why: 'You want the two smallest numbers in the line.' }, fx: { n: s.fx.n + 1, kind: 'pick' } }
  }
  if (picks.every(p => f.expect!.includes(p))) {
    const nx = s.L.F[s.i + 1]
    return move({ ...s, solved: plus(s.solved, s.i), say: f.ask === 'merge' && nx ? { cap: `Yes! ${nx.cap}`, why: nx.why } : null }, s.i + 1, true)
  }
  const bad = picks.filter(p => !f.expect!.includes(p))
  let say: Say
  if (f.ask === 'bit') say = { warn: true, cap: `Other way: ${f.want} means ${dir(f.want!)}.`, why: '0 goes left and 1 goes right.' }
  else {
    const heavy = Math.max(...bad.map(p => N[p].w))
    const want = Math.min(...f.expect!.filter(e => !picks.includes(e)).map(e => N[e].w))
    say = heavy === want
      ? { warn: true, cap: 'So close! Those weigh the same.', why: 'That would also make a working tree. Our rule for ties: take whoever is further left in the line.' }
      : { warn: true, cap: `Not quite: ${heavy} is heavier than ${want}.`, why: `There is still a ${want} in the line. Pick the two smallest numbers.` }
  }
  const miss = s.miss + 1
  return { ...s, picks: [], missed: plus(s.missed, s.i), miss, hint: s.hint || miss > 1, say, fx: { n: s.fx.n + 1, kind: 'wrong', ids: bad } }
}

function flip(s: Session, k: number): Session {
  if (frame(s).view !== 'play') return s
  const flips = s.flips.has(k) ? minus(s.flips, k) : plus(s.flips, k)
  const report = flips.size ? flipReport(s.L, flips) : null
  return { ...s, flips, say: report && { cap: report.cap, why: report.why }, fx: { n: s.fx.n + 1, kind: flips.has(k) ? 'flip' : 'unflip' } }
}

const SCRUB_MAX = 700

/** The rail runs 0 to SCRUB_MAX across the parts; a value picks the nearest step of its part. */
function scrub(s: Session, value: number): Session {
  const v = Math.min(PARTS.length * 100 - 0.1, (value / SCRUB_MAX) * PARTS.length * 100)
  const part = Math.floor(v / 100)
  if (part === PRACTICE_PART && !s.L.practice) return practise(s, s.pk)
  const cur = part < PRACTICE_PART && s.L.practice ? start(lesson(s.main), s.main, s.pk, s.fx) : s
  const inPart = cur.L.F.map((f, k) => [f, k] as const).filter(([f]) => f.ph === part)
  if (!inPart.length) return cur
  const k = inPart[Math.round((v / 100 - part) * (inPart.length - 1))][1]
  return k === cur.i ? cur : step(cur, k)
}

function words(s: Session): Say {
  const f = frame(s)
  const N = s.L.N
  const both = f.ask ? f.expect!.map(e => N[e]) : []
  let cap = f.cap
  let why = f.why
  if (f.ask && s.shown.has(s.i)) {
    cap = f.ask === 'merge' ? `These two: ${both[0].w} and ${both[1].w} are the smallest numbers in the line.` : `${f.want} means ${dir(f.want!)}: this one.`
    why = 'Press the red button to carry on, or Try it again to do it yourself.'
  } else if (f.ask && s.solved.has(s.i)) {
    cap = f.ask === 'merge' ? `You got this one: ${both[0].w} and ${both[1].w}.` : `You got this one: ${f.want} means ${dir(f.want!)}.`
    why = 'Press Try it again to redo it, or carry on.'
  }
  if (s.playing && f.ph === 4 && f.view === 'work') { cap = 'Swap each letter for its code from the list.'; why = 'Watch the bits pile up at the bottom.' }
  if (s.playing && f.ph === 5 && f.view === 'decode') { cap = 'Follow the bits: 0 is left, 1 is right.'; why = 'Reaching a letter means write it down and go back to the top.' }
  if (s.L.practice && s.i === s.L.F.length - 1) {
    const asks = s.L.F.map((x, k) => [x, k] as const).filter(([x]) => x.ask)
    if (asks.every(([, k]) => s.solved.has(k) || s.shown.has(k))) {
      const right = asks.filter(([, k]) => s.solved.has(k) && !s.missed.has(k)).length
      why += ` You got ${right} of ${asks.length} right on the first try.`
    }
  }
  if (s.say) return s.say
  return { cap, why }
}

const prefersStill = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export default function HuffmanCodingExplorer() {
  const [s, setS] = useState<Session>(() => start(lesson(PRESETS[0]), PRESETS[0], 0, { n: 0, kind: 'step' }))
  const [drawer, setDrawer] = useState(false)
  const [draft, setDraft] = useState(PRESETS[0])
  const [error, setError] = useState('')
  const [sound, setSound] = useState(false)

  const svgRef = useRef<SVGSVGElement>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const knobRef = useRef<HTMLElement>(null)
  const fillRefs = useRef<HTMLElement[]>([])
  const sayRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const labelRef = useRef<HTMLSpanElement>(null)
  const sceneRef = useRef<Scene | null>(null)
  const soundRef = useRef(sound)
  const firstLabel = useRef(true)

  const f = frame(s)
  const open = isOpen(s)
  const nx = s.L.F[s.i + 1]
  const say = words(s)
  const label = open ? (f.ask === 'merge' ? (s.picks.length ? 'Pick one more' : 'Pick two from the line') : 'Click where it goes')
    : nx ? nx.verb! : s.L.practice ? 'Try another word' : 'Build one yourself'
  const answered = !!f.ask && (s.solved.has(s.i) || s.shown.has(s.i))
  const link = open ? 'Show me' : answered ? 'Try it again' : s.playing ? 'Pause' : s.flips.size ? 'Undo the flips'
    : f.ph > 0 && f.ph < PRACTICE_PART && f.of - 1 - f.j > 1 ? `Play the rest of ${PARTS[f.ph]}` : ''
  const at = (f.ph + (f.of === 1 ? 1 : f.j / (f.of - 1))) / PARTS.length

  useEffect(() => {
    const previous = document.title
    document.title = 'Huffman Coding · Class Resources'
    return () => { document.title = previous }
  }, [])

  useEffect(() => { soundRef.current = sound }, [sound])

  /* ----- the picture ----- */
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const scene = new Scene(svg, {
      onNode: id => setS(cur => answer(cur, id)),
      onBit: k => setS(cur => flip(cur, k)),
    }, prefersStill())
    if (railRef.current && knobRef.current) scene.attachRail(railRef.current, knobRef.current, fillRefs.current)
    sceneRef.current = scene
    const onResize = () => scene.refresh()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      scene.destroy()
      sceneRef.current = null
    }
  }, [])

  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return
    const was = document.activeElement
    scene.show(s.L, { i: s.i, picks: s.picks, hint: s.hint, flips: s.flips, open: isOpen(s) })
    scene.progress(at)
    // A question takes the focus to its first choice; an answer hands it back to the main button.
    if (isOpen(s) && (was === nextRef.current || was === document.body || !was)) scene.choices()[0]?.focus({ preventScroll: true })
    else if (!isOpen(s) && was && svgRef.current?.contains(was) && !was.classList.contains('HB')) nextRef.current?.focus({ preventScroll: true })
  }, [s, at])

  useEffect(() => {
    const { kind, ids } = s.fx
    if (s.fx.n === 0) return
    if (kind === 'wrong' && ids) sceneRef.current?.shake(ids)
    if (!soundRef.current) return
    if (kind === 'step') stepSound(s.L, frame(s))
    else if (kind === 'pick') blip(500, 0.04)
    else if (kind === 'wrong') blip(150, 0.16, 'square')
    else blip(kind === 'flip' ? 260 : 520)
    // Only a new effect counter should make a sound, not every change to the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.fx])

  /* ----- playing a part ----- */
  useEffect(() => {
    if (!s.playing) return
    const timer = window.setTimeout(() => setS(cur => (cur.playing ? carryOn(move(cur, cur.i + 1), frame(cur).ph) : cur)), beat(frame(s)))
    return () => window.clearTimeout(timer)
    // The timer restarts on each step, not on every change to the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.playing, s.i, s.L])

  /* ----- the sentence crossfades, the button label slides in ----- */
  useLayoutEffect(() => {
    const box = sayRef.current
    if (!box) return
    box.classList.toggle('hf-say--warn', !!say.warn)
    const key = `${say.cap}\n${say.why}`
    if (box.dataset.said === key) return
    box.dataset.said = key
    const still = prefersStill()
    const old = box.lastElementChild as HTMLElement | null
    const line = document.createElement('div')
    const head = document.createElement('h2')
    const body = document.createElement('p')
    head.textContent = say.cap
    body.textContent = say.why
    line.append(head, body)
    box.append(line)
    ;[...box.children].slice(0, -2).forEach(x => x.remove())
    const y = still ? 0 : 8
    if (old) {
      old.animate([{ opacity: getComputedStyle(old).opacity, transform: 'none' }, { opacity: 0, transform: `translateY(${-y}px)` }], { duration: 130, fill: 'forwards', easing: 'ease-out' })
        .onfinish = () => old.remove()
    }
    line.animate([{ opacity: 0, transform: `translateY(${y}px)` }, { opacity: 1, transform: 'none' }], { duration: 340, delay: old ? 70 : 0, fill: 'backwards', easing: 'cubic-bezier(.16, 1, .3, 1)' })
  }, [say.cap, say.why, say.warn])

  useLayoutEffect(() => {
    if (firstLabel.current) { firstLabel.current = false; return }
    labelRef.current?.animate([{ opacity: 0, transform: `translateX(${prefersStill() ? 0 : 8}px)` }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.16, 1, .3, 1)' })
  }, [label])

  /* ----- keys: arrows step, 0 and 1 answer a bit question ----- */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (target instanceof HTMLInputElement && target.type !== 'range') return
      if (event.key === 'ArrowRight') { event.preventDefault(); setS(cur => next(cur)) }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); setS(cur => step(cur, cur.i - 1)) }
      else if (event.key === '0' || event.key === '1') {
        const bit = event.key
        setS(cur => {
          const g = frame(cur)
          return isOpen(cur) && g.ask === 'bit' ? answer(cur, cur.L.N[g.from!].kids![+bit]) : cur
        })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /* ----- changing the message ----- */
  function loadMessage(raw: string) {
    const { text, error: problem } = checkMessage(raw)
    setError(problem)
    if (problem) return
    setDraft(text)
    setDrawer(false)
    setS(cur => start(lesson(text), text, cur.pk, cur.fx))
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    loadMessage(draft)
  }

  function toggleSound() {
    const on = !sound
    setSound(on)
    soundRef.current = on
    if (on) blip(640)
  }

  return (
    <main className="page al-page hf-page">
      <div className="hf-wrap">
        <div className="hf-top">
          <h1 className="h2">Huffman Coding</h1>
          <div className="hf-tools">
            <span className="hf-keys">Keys: <kbd>←</kbd> <kbd>→</kbd> step, <kbd>0</kbd> <kbd>1</kbd> choose a branch</span>
            <button type="button" className={`btn btn--outline btn--sm${s.i || s.L.practice ? '' : ' hf-hide'}`} onClick={() => setS(restart)}>Start over</button>
            <button type="button" className="btn btn--outline btn--sm" aria-expanded={drawer} aria-controls="hf-drawer" onClick={() => setDrawer(o => !o)}>Change the message</button>
            <button type="button" className="btn btn--outline btn--sm" aria-pressed={sound} onClick={toggleSound}>Sound: {sound ? 'on' : 'off'}</button>
          </div>
        </div>

        <div className={`hf-drawer${drawer ? ' hf-drawer--open' : ''}`} id="hf-drawer">
          <div>
            <div className="hf-drawer__in">
              <form className="hf-drawer__form" onSubmit={onSubmit}>
                <label htmlFor="hf-msg">Your message</label>
                <input id="hf-msg" className="input" maxLength={24} autoComplete="off" spellCheck={false} value={draft} onChange={e => setDraft(e.target.value)} />
                <button className="btn btn--sm">Use it</button>
              </form>
              <div className="hf-chips">
                {PRESETS.map(p => <button key={p} type="button" onClick={() => loadMessage(p)}>{p}</button>)}
              </div>
              {error && <div className="error-text" role="alert">{error}</div>}
            </div>
          </div>
        </div>

        <div className="hf-rail" ref={railRef}>
          <div className="hf-segs">
            {PARTS.map((part, p) => (
              <div key={part} className={`hf-seg${p === f.ph ? ' hf-seg--now' : p < f.ph ? ' hf-seg--done' : ''}`}>
                <b ref={node => { if (node) fillRefs.current[p] = node }} />
                <span>{part}</span>
              </div>
            ))}
          </div>
          <input
            type="range" className="hf-scrub" min={0} max={SCRUB_MAX} value={at * SCRUB_MAX}
            aria-label="Place in the lesson" aria-valuetext={`${PARTS[f.ph]}, step ${f.j + 1} of ${f.of}`}
            onChange={e => setS(cur => scrub(cur, +e.target.value))}
          />
          <i className="hf-knob" ref={knobRef} />
        </div>

        <section className="hf-coach">
          <div className="hf-say" ref={sayRef} />
          <p className="hf-sr" aria-live="polite">{say.cap} {say.why}</p>
          <div className="hf-act">
            <button type="button" className="btn btn--outline hf-back" disabled={!s.i} onClick={() => setS(cur => step(cur, cur.i - 1))}>Back</button>
            <button type="button" ref={nextRef} className={`btn hf-next${s.i === 0 && !s.L.practice ? ' hf-next--nudge' : ''}`} disabled={open} onClick={() => setS(next)}>
              <span ref={labelRef}>{label}</span>
              <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M4 10h11M10 5l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2.4" /></svg>
            </button>
            <button type="button" className="hf-link" onClick={() => setS(second)}>{link}</button>
          </div>
        </section>

        <div className="mem-viz-frame hf-frame">
          <svg ref={svgRef} className="hf-svg" viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} role="group" aria-label="Huffman coding picture" />
        </div>
      </div>
    </main>
  )
}
