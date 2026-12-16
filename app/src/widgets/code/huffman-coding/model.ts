/* ============================================================
 * Huffman Coding: the lesson behind the explorer.
 *
 * lesson(text) turns a message into a list of frames, one per press of
 * the main button: why compression helps, counting letters, building the
 * tree from a priority queue, reading off the codes, encoding, decoding,
 * and a bit-flipping experiment. lesson(word, secret) is the practice
 * round: the student builds the tree for `word` alone and then decodes
 * `secret` with it.
 *
 * Each frame is a whole snapshot (which pieces stand in the line, what is
 * counted, encoded or decoded so far, what to light up) plus the caption,
 * so the picture can be stepped both ways and dragged to any point. The
 * caption text is generated from the real tree, so every claim it makes
 * is checked in model.test.ts against many messages.
 *
 * Tie rule: lightest first; on a tie, whoever has waited longest (letters
 * in order of first appearance, then joined pieces in order of creation).
 * The first piece taken goes on the left and gets 0.
 *
 * Pure logic, no React. scene.ts draws a frame; index.tsx is the page.
 * ============================================================ */

/** The tree has room for this many different letters, and the message for this many characters. */
export const MAX_LENGTH = 24
export const MAX_SYMBOLS = 10

export const PARTS = ['Why', 'Count', 'Build', 'Codes', 'Encode', 'Decode', 'Practice'] as const
export const PRACTICE_PART = PARTS.length - 1

export const PRESETS = ['ABRACADABRA', 'MISSISSIPPI', 'go go gophers', 'she sells sea shells']

/** Practice words, each with a secret word spelled from its own letters. */
export const PRACTICE: [word: string, secret: string][] = [
  ['BANANA', 'NAAN'],
  ['TOMATO', 'MOAT'],
  ['LETTER', 'TREE'],
  ['PEPPER', 'PEER'],
  ['COFFEE', 'FOE'],
]

export type View = 'hook' | 'idea' | 'work' | 'compare' | 'decode' | 'play'
export type Ask = 'merge' | 'bit'
export type Bit = '0' | '1'

/** A letter (leaf) or a joined piece (internal node). Ids are creation order. */
export interface HuffNode {
  id: number
  w: number
  sym?: string
  /** Positions of this letter in the message (leaves only). */
  at: number[]
  kids?: [number, number]
  up?: number
  bit?: 0 | 1
  /** How captions name it: “A”, or “C+D” for a joined piece. */
  name: string
  /** Node ids from the root's child down to this leaf; with `code` set on leaves only. */
  path: number[]
  code: string
}

export interface Frame {
  /** Index into PARTS. */
  ph: number
  view: View
  /** Pieces standing in the line, front first (the whole tree once it is built). */
  roots: number[]
  /** Roots lowered a row to show they are being taken. */
  drop: number[]
  hot: number[]
  /** Edges to light, by child id, top first. */
  path: number[]
  /** Letters counted so far. */
  known: number
  /** Rows of the code list shown so far. */
  codes: number
  /** Letters encoded so far. */
  enc: number
  /** Bits read so far while decoding (-1 before). */
  bit: number
  /** Where the decoding cursor sits. */
  cur: number | null
  /** Letters decoded so far. */
  dec: number
  /** Message positions to ring in gold. */
  rings: number[]
  /** The letter this step is about, in Codes and Encode. */
  now?: number
  /** What the main button says to get into this frame. */
  verb?: string
  cap: string
  why: string
  ask?: Ask
  expect?: number[]
  /** For a bit question: the node to go down from, and the bit to follow. */
  from?: number
  want?: Bit
  /** Position within its part, and the part's length. */
  j: number
  of: number
}

export interface Span { sym: string; s: number; e: number }

export interface Lesson {
  text: string
  chars: string[]
  n: number
  /** The letters to decode: the message itself, or the practice secret. */
  dchars: string[]
  dn: number
  N: HuffNode[]
  leaves: HuffNode[]
  /** Leaves in code-list order: shortest code first. */
  rows: HuffNode[]
  by: Record<string, number>
  F: Frame[]
  bits: string
  /** For each bit, which letter of dchars it belongs to. */
  own: number[]
  /** Where each letter's code starts and ends in `bits`. */
  spans: Span[]
  root: number
  m: number
  minW: number
  practice: boolean
  secret?: string
}

export const vis = (c: string) => (c === ' ' ? '␣' : c)
export const quote = (c: string) => `“${vis(c)}”`
export const dir = (b: string) => (b === '0' ? 'left' : 'right')
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)
const list = (a: string[]) => (a.length < 2 ? a[0] : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`)

type FrameIn = Omit<Partial<Frame>, 'cap' | 'why'> & { cap: string; why: string }

export function lesson(text: string, secret?: string): Lesson {
  const practice = secret !== undefined
  const chars = [...text]
  const n = chars.length
  const N: HuffNode[] = []
  const by: Record<string, number> = {}
  chars.forEach((c, i) => {
    if (!(c in by)) {
      by[c] = N.length
      N.push({ id: N.length, sym: c, w: 0, at: [], name: quote(c), path: [], code: '' })
    }
    const leaf = N[by[c]]
    leaf.w++
    leaf.at.push(i)
  })
  const leaves = [...N]
  const m = leaves.length
  const order = (a: number, b: number) => N[a].w - N[b].w || a - b
  const byCount = [...leaves].sort((a, b) => b.w - a.w || a.id - b.id)
  const common = byCount[0]
  const rare = byCount[m - 1]
  const flat = common.w === rare.w
  const under = (x: HuffNode): string[] => (x.sym !== undefined ? [vis(x.sym)] : x.kids!.flatMap(k => under(N[k])))
  const nameOf = (x: HuffNode) => {
    const u = under(x)
    return u.length > 3 ? `the ${x.w}` : `“${u.join('+')}”`
  }

  const F: Frame[] = []
  const add = (o: FrameIn) => F.push({
    ph: 0, view: 'work', roots: leaves.map(l => l.id), drop: [], hot: [], path: [], known: m, codes: 0, enc: 0,
    bit: -1, cur: null, dec: 0, rings: [], j: 0, of: 0, ...o,
  })

  let queue = leaves.map(l => l.id).sort(order)

  /* ----- why and count (the practice round starts already counted) ----- */
  if (!practice) {
    add({ view: 'hook', known: 0, cap: `To a computer, this message is ${8 * n} bits.`, why: 'A bit is one 0 or 1. Plain text spends 8 bits on every letter, whether the letter is common or rare.' })
    add({
      view: 'idea', known: 0, verb: 'Can we use fewer?', rings: common.at, cap: 'Idea: give common letters shorter codes.',
      why: flat
        ? 'Here every letter is equally common, so watch how much it can still save.'
        : `${quote(common.sym!)} appears ${times(common.w)} but ${quote(rare.sym!)} only ${times(rare.w)}. Spend fewer bits on ${quote(common.sym!)} and more on ${quote(rare.sym!)}, and the total shrinks.`,
    })
    leaves.forEach((l, k) => add({
      ph: 1, roots: leaves.slice(0, k + 1).map(x => x.id), known: k + 1, rings: l.at, hot: [l.id], verb: `Count ${quote(l.sym!)}`,
      cap: `${quote(l.sym!)} appears ${times(l.w)}.`,
      why: k === 0 ? 'The number on its tile is called its weight. Common letters are heavy, rare letters are light.'
        : k === m - 1 ? 'That is every letter counted.' : 'Same again: gather the copies and write down how many.',
    }))
    add({ ph: 1, roots: [...queue], verb: 'Line them up', cap: 'Now they stand in line, lightest first.', why: 'This line is called a priority queue: the lightest is always served first. If two weigh the same, the one we met first goes first.' })
  } else {
    add({ ph: PRACTICE_PART, roots: [...queue], verb: 'Build one yourself', cap: `New word: ${text}. The letters are counted and already in line.`, why: 'Build the tree yourself: pick the two lightest each time. The page joins them and puts the result back in line.' })
  }

  /* ----- build: take the two lightest, join, put back ----- */
  const yours = practice ? -1 : m - 1 >= 3 ? Math.min(3, m - 2) : 0
  for (let k = 1; queue.length > 1; k++) {
    const [a, b, ...rest] = queue
    const A = N[a]
    const B = N[b]
    const p: HuffNode = { id: N.length, w: A.w + B.w, at: [], kids: [a, b], name: '', path: [], code: '' }
    N.push(p)
    A.up = B.up = p.id
    A.bit = 0
    B.bit = 1
    p.name = nameOf(p)
    const sorted = [...rest, p.id].sort(order)
    const pos = sorted.indexOf(p.id)
    const ties = rest.filter(r => N[r].w === p.w)
    const place = ties.length === 1 ? `It stands behind ${N[ties[0]].name}, which also weighs ${p.w} and was waiting first.`
      : ties.length > 1 ? ties.length <= 3 ? `It stands behind ${list(ties.map(t => N[t].name))}, which also weigh ${p.w} and were waiting first.`
        : `It stands behind the others that weigh ${p.w}, which were waiting first.`
        : pos === sorted.length - 1 ? 'It is the heaviest now, so it goes to the end of the line.'
          : pos === 0 ? 'It is still the lightest, so it stays at the front.' : 'It goes in front of everything heavier.'
    if (practice) {
      add({ ph: PRACTICE_PART, roots: [...queue], ask: 'merge', expect: [a, b], verb: k === 1 ? 'Start building' : 'Next pick', cap: 'Pick the two lightest.', why: `${queue.length} pieces in the line. When one is left, the tree is done.` })
      add({
        ph: PRACTICE_PART, roots: sorted, hot: [p.id], verb: 'Join them',
        cap: rest.length ? `${A.w} + ${B.w} = ${p.w}, back in line.` : `${A.w} + ${B.w} = ${p.w}. The tree is done!`,
        why: rest.length ? place : 'Now use it to read a secret word.',
      })
    } else {
      const pick: FrameIn = {
        ph: 2, roots: [...queue], drop: [a, b], hot: [a, b],
        verb: k === 1 ? 'Take the two lightest' : rest.length ? 'Again: two lightest' : 'Take the last two',
        cap: rest.length ? `Take the two lightest: ${A.name} and ${B.name}.` : 'Only two left, so take both.',
        why: k === 1 ? 'Start with the rarest letters: whatever is joined first ends up with the longest codes.'
          : k === 2 ? 'Same move every time: take the two lightest, join them, put the result back.'
            : rest.length ? 'Take two, join them, put the result back.' : 'Joining them finishes the tree.',
      }
      if (k === yours) add({ ...pick, drop: [], hot: [], ask: 'merge', expect: [a, b], verb: 'My turn to try', cap: 'Your turn: pick the two lightest.', why: 'Look at the numbers on the pieces standing on the line.' })
      else add(pick)
      const join: FrameIn = { ph: 2, roots: [p.id, ...rest], hot: [p.id], verb: 'Join them', cap: `Join them: ${A.w} + ${B.w} = ${p.w}.`, why: 'The first one you took goes on the left, on branch 0. The second goes on the right, on branch 1.' }
      const back: FrameIn = { ph: 2, roots: sorted, hot: [p.id], verb: 'Put it back in line', cap: `The new ${p.w} goes back in line.`, why: place }
      if (!rest.length) add({ ...join, cap: `Join them: ${A.w} + ${B.w} = ${p.w}. The tree is finished!`, why: `One piece is left, holding all ${n} letters. Every letter has its own path from the top.` })
      else if (k === 1) { add(join); add(back) }
      else add({ ...back, verb: 'Join and put back', cap: `${A.w} + ${B.w} = ${p.w}, and back in line.`, why: k === 2 ? `Each join pushes the letters under it one level down, and every level adds one bit to their codes. ${place}` : place })
    }
    queue = sorted
  }

  const root = queue[0]
  const up = (id: number) => {
    const out: number[] = []
    while (N[id].up !== undefined) { out.unshift(id); id = N[id].up! }
    return out
  }
  for (const l of leaves) {
    l.path = up(l.id)
    l.code = l.path.map(id => N[id].bit).join('')
  }
  const rows = [...leaves].sort((a, b) => a.code.length - b.code.length || a.code.localeCompare(b.code))
  const tree = { roots: [root] }
  const way = (code: string) => [...code].map(dir).join(', ')
  const same = rows[0].code.length === rows[m - 1].code.length
  const dchars = practice ? [...secret!] : chars
  const dn = dchars.length
  let bits = ''
  const own: number[] = []
  dchars.forEach((c, i) => {
    const code = N[by[c]].code
    for (let k = 0; k < code.length; k++) own.push(i)
    bits += code
  })

  /* ----- codes, encode, compare ----- */
  if (!practice) {
    rows.forEach((l, j) => add({
      ...tree, ph: 3, codes: j + 1, now: l.id, hot: [l.id], path: l.path, verb: j ? `Find ${quote(l.sym!)}` : 'Read the codes',
      cap: `To reach ${quote(l.sym!)}, go ${way(l.code)}: ${l.code}.`,
      why: j === 0 ? `Start at the top and write down the label on each branch you pass.${same ? '' : ` ${quote(l.sym!)} is near the top, so its code is short.`}`
        : 'Same thing: start at the top and write down each label you pass.',
    }))
    const last = rows[m - 1]
    const first = rows[0]
    add({
      ...tree, ph: 3, codes: m, verb: 'Why does this work?',
      cap: same ? 'Every letter ended up equally deep.' : `${quote(last.sym!)} is ${last.code.length} levels down. ${quote(first.sym!)} is only ${first.code.length}.`,
      why: same
        ? m === 2 ? 'With only two different letters, each one gets a single bit.'
          : flat ? 'Every letter is equally common, so none deserves a shorter code. Huffman coding never does worse than giving every letter the same length.'
            : 'The counts are not different enough to change the lengths. Huffman coding never does worse than giving every letter the same length.'
        : last.w < first.w ? 'Every join pushed the letters under it one level down. Rare letters were joined first, so they were pushed down the most. Swapping left and right would change the codes, but not their lengths.'
          : 'Letters with equal counts can end up at different depths. The total still comes out as small as possible.',
    })
    let run = 0
    chars.forEach((c, i) => {
      const l = N[by[c]]
      run += l.code.length
      add({
        ...tree, ph: 4, codes: m, enc: i + 1, now: l.id, rings: [i], verb: i ? `Look up ${quote(c)}` : 'Encode the message',
        cap: `${quote(c)} becomes ${l.code}.`,
        why: i === 0 ? 'Swap each letter for its code from the list on the right.'
          : i === n - 1 ? `Done: the whole message is ${run} bits.` : `${run} bits so far. Plain text would already be at ${8 * (i + 1)}.`,
      })
    })
    add({
      ...tree, ph: 4, view: 'compare', codes: m, enc: n, verb: 'Compare the sizes',
      cap: `${8 * n} bits became ${bits.length}. That is ${Math.round(100 * (1 - bits.length / 8 / n))}% smaller.`,
      why: 'Each letter costs its count times its code length: see the sums. To read it back, the other computer also needs the tree.',
    })
  }

  /* ----- decode: one bit per step; the student takes over one letter (all of them in practice) ----- */
  const codeOf = (c: string) => N[by[c]].code
  const seen = dchars.findIndex(c => codeOf(c).length > 1)
  let turn = -1
  if (!practice && seen >= 0) {
    turn = dchars.findIndex((c, j) => j > seen && codeOf(c).includes('0') && codeOf(c).includes('1'))
    if (turn < 0 && seen + 1 < dn) turn = seen + 1
  }
  const ph = practice ? PRACTICE_PART : 5
  let cur = root
  let dec = 0
  let asked = 0
  for (let b = 0; b <= bits.length; b++) {
    const leaf = b > 0 && N[cur].sym !== undefined
    if (leaf) dec++
    const end = b === bits.length
    const from = leaf || b === 0 ? root : cur
    const want = bits[b] as Bit
    const ask = !end && (practice || own[b] === turn)
    let cap = b === 0 ? (practice ? `Read the secret word: ${bits}.` : 'Now read it back, using only the bits and the tree.')
      : leaf ? `${bits[b - 1]} means ${dir(bits[b - 1])}, and that lands on ${quote(N[cur].sym!)}. Write it down.`
        : `${bits[b - 1]} means go ${dir(bits[b - 1])}.`
    let why = b === 0 ? (practice ? 'Same as before: start at the top, 0 is left, 1 is right. A letter means write it down and go back to the top.' : 'Nothing marks where one letter stops and the next starts. Watch how the tree sorts that out.')
      : leaf ? 'Letters only sit at the ends of branches, so reaching one means its code is over. Jump back to the top.'
        : 'Not at a letter yet, so keep reading.'
    const base: Partial<Frame> = { ...tree, ph, view: 'decode', codes: practice ? 0 : m, enc: dn, bit: b, cur, dec, path: up(cur) }
    // Landing on a letter gets its own step before the student is asked for the next bit.
    if (ask && (leaf || b === 0)) add({ ...base, verb: b ? (practice ? 'Next letter' : 'Read the next bit') : (practice ? 'Read the secret word' : 'Now decode it'), cap, why })
    if (ask) {
      cap = `${practice ? 'The' : 'Your turn: the'} next bit is ${want}. Click where it goes.`
      why = leaf || b === 0 ? 'Start from the top of the tree. 0 is left, 1 is right.' : 'Not at a letter yet, so keep going. 0 is left, 1 is right.'
    }
    if (end) {
      cap = practice ? `The secret word is “${secret}”!` : 'The message is back, letter for letter.'
      why = practice ? 'You built the tree and read the code by yourself. That is all of Huffman coding.'
        : 'Letters only sit at the ends of branches, so no code is the start of another code. That is why the bits need no gaps.'
    }
    const verb = ask ? (practice ? (asked ? 'Next bit' : 'Start reading') : (leaf && !asked ? 'Let me try one' : 'Read the next bit'))
      : b ? (practice ? 'Next bit' : 'Read the next bit') : 'Now decode it'
    if (ask) asked++
    add({
      ...base, verb, cap, why,
      ...(ask && (leaf || b === 0) ? { cur: root, path: [] } : {}),
      ...(ask ? { ask: 'bit' as const, from, want, expect: [N[from].kids![+want]] } : {}),
    })
    if (!end) cur = N[from].kids![+want]
  }
  if (!practice) add({ ...tree, ph: 5, view: 'play', codes: m, enc: n, bit: bits.length, dec: n, verb: 'Now try to break it', cap: 'Click any bit to flip it.', why: 'See how many letters one wrong bit spoils. Click it again to put it back.' })

  F.forEach((f, i) => {
    f.j = F.slice(0, i).filter(x => x.ph === f.ph).length
    f.of = F.filter(x => x.ph === f.ph).length
  })
  const out: Lesson = { text, chars, n, dchars, dn, N, leaves, rows, by, F, bits, own, spans: [], root, m, minW: rare.w, practice, secret }
  out.spans = spans(out, bits).found
  return out
}

/** Reads bits down the tree: the letters found, each with the bits it covers, and where any unfinished code starts (-1 if none). */
export function spans(L: Lesson, bits: string): { found: Span[]; left: number } {
  let c = L.root
  let s = 0
  const found: Span[] = []
  for (let k = 0; k < bits.length; k++) {
    c = L.N[c].kids![+bits[k]]
    const sym = L.N[c].sym
    if (sym !== undefined) {
      found.push({ sym, s, e: k + 1 })
      s = k + 1
      c = L.root
    }
  }
  return { found, left: s < bits.length ? s : -1 }
}

export const decode = (L: Lesson, bits: string) => spans(L, bits).found.map(x => x.sym)

export const flipBits = (bits: string, flips: ReadonlySet<number>) => [...bits].map((b, k) => (flips.has(k) ? (b === '1' ? '0' : '1') : b)).join('')

/** What the flip experiment says about the bits as they now are. */
export function flipReport(L: Lesson, flips: ReadonlySet<number>): { cap: string; why: string; wrong: number } {
  const now = spans(L, flipBits(L.bits, flips))
  const orig = L.spans
  const good = (x: Span) => orig.some(y => y.s === x.s && y.e === x.e && y.sym === x.sym)
  const wrong = now.found.filter(x => !good(x)).length
  const first = Math.min(...flips)
  const same = now.left < 0 && now.found.length === orig.length && now.found.every((x, j) => x.s === orig[j].s && x.e === orig[j].e)
  const ends = new Set(orig.map(x => x.e))
  const meet = now.found.some(x => x.e > first && x.e < L.bits.length && ends.has(x.e))
  const why = now.left >= 0 ? 'The bits ran out partway down the tree, so the last ones do not make a letter.'
    : same ? (flips.size > 1 ? 'Only the letters you flipped changed, because their new codes are the same length.' : 'Only that letter changed, because its new code is the same length.')
      : meet ? 'The damage stopped once the codes lined up again.' : 'The wrong bit shifted where the later codes start, all the way to the end.'
  return {
    cap: `Now it reads “${now.found.map(x => x.sym).join('')}”: ${wrong} ${wrong === 1 ? 'letter is' : 'letters are'} wrong.`,
    why: `${why} Click a bit again to put it back.`,
    wrong,
  }
}

/** Tidies pasted text and checks it fits the picture. */
export function checkMessage(raw: string): { text: string; error: string } {
  const text = raw.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim()
  const kinds = new Set(text).size
  const error = !text ? 'Type a message first.'
    : /[^\x20-\x7E]/.test(text) ? 'Use plain letters, numbers and punctuation. Emoji and accented letters take more than 8 bits each.'
      : text.length > MAX_LENGTH ? `Keep it to ${MAX_LENGTH} characters, so every letter fits on screen.`
        : kinds < 2 ? 'Use at least two different letters.'
          : kinds > MAX_SYMBOLS ? `Use ${MAX_SYMBOLS} different letters or fewer, so the tree stays readable.` : ''
  return { text, error }
}
