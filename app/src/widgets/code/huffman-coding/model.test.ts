import { describe, expect, it } from 'vitest'
import { MAX_SYMBOLS, PARTS, PRACTICE, PRACTICE_PART, PRESETS, checkMessage, decode, flipBits, flipReport, lesson, spans } from './model'

/* The tree and codes are checked against a hand-worked example and against
   the properties every Huffman code has; the captions are checked against
   what the tree really looks like, because they are written from templates. */

const codes = (text: string) => Object.fromEntries(lesson(text).leaves.map(l => [l.sym, l.code]))

/** Seeded so a failure can be reproduced. */
function* messages(count: number) {
  let seed = 7
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
  const pool = 'abcdefghijklmnop '
  for (let k = 0; k < count; k++) {
    const kinds = 2 + Math.floor(rand() * 9)
    const len = kinds + Math.floor(rand() * (24 - kinds))
    let text = pool.slice(0, kinds)
    while (text.length < len) text += pool[Math.floor(rand() ** 2 * kinds)]
    yield text
  }
}

describe('the tree and its codes', () => {
  it('builds ABRACADABRA as worked by hand, with the tie rule', () => {
    expect(codes('ABRACADABRA')).toEqual({ A: '0', B: '110', R: '111', C: '100', D: '101' })
    expect(lesson('ABRACADABRA').bits).toHaveLength(23)
  })

  it('gives equally common letters codes of equal length', () => {
    expect(Object.values(codes('abcd'))).toEqual(['00', '01', '10', '11'])
  })

  it('gives each of two letters a single bit', () => {
    expect(codes('aaab')).toEqual({ a: '1', b: '0' })
  })

  it('makes prefix-free codes that fill the tree (Kraft sum of 1) and decode back to the message', () => {
    for (const text of [...PRESETS, ...messages(300)]) {
      const L = lesson(text)
      const all = L.leaves.map(l => l.code)
      for (const a of all) for (const b of all) if (a !== b) expect(b.startsWith(a)).toBe(false)
      expect(L.leaves.reduce((sum, l) => sum + 2 ** -l.code.length, 0)).toBeCloseTo(1, 12)
      expect(decode(L, L.bits).join('')).toBe(text)
      expect(L.bits.length).toBe(L.leaves.reduce((sum, l) => sum + l.w * l.code.length, 0))
    }
  })

  it('records where each letter sits in the bits', () => {
    const L = lesson('ABRACADABRA')
    expect(L.spans.map(x => x.sym).join('')).toBe('ABRACADABRA')
    expect(L.spans[1]).toEqual({ sym: 'B', s: 1, e: 4 })
  })
})

describe('frames', () => {
  for (const text of [...PRESETS, 'hello', 'aaab', 'I love cs']) {
    const L = lesson(text)
    it(`walks through every part in order for "${text}"`, () => {
      const parts = L.F.map(f => f.ph)
      expect(parts).toEqual([...parts].sort((a, b) => a - b))
      expect(new Set(parts)).toEqual(new Set([0, 1, 2, 3, 4, 5]))
      L.F.forEach((f, i) => {
        expect(f.cap.length).toBeGreaterThan(5)
        expect(f.why.length).toBeGreaterThan(5)
        if (i) expect(f.verb).toBeTruthy()
        expect(f.j).toBeLessThan(f.of)
      })
    })

    it(`asks for the two lightest that are really waiting first for "${text}"`, () => {
      for (const f of L.F.filter(x => x.ask === 'merge')) {
        const line = f.roots.map(r => L.N[r])
        const sorted = [...line].sort((a, b) => a.w - b.w || a.id - b.id)
        expect(f.expect).toEqual([sorted[0].id, sorted[1].id])
        expect(f.roots.slice(0, 2)).toEqual(f.expect)
      }
    })

    it(`ends the build with one piece and the decode with the whole message for "${text}"`, () => {
      const built = L.F.filter(f => f.ph === 2).at(-1)!
      expect(built.roots).toHaveLength(1)
      expect(L.F.filter(f => f.view === 'decode').at(-1)!.dec).toBe(L.n)
    })

    it(`hands the student one merge and one letter to decode for "${text}"`, () => {
      expect(L.F.filter(f => f.ask === 'merge').length).toBe(L.m - 1 >= 3 ? 1 : 0)
      for (const f of L.F.filter(x => x.ask === 'bit')) expect(L.N[f.from!].kids![+f.want!]).toBe(f.expect![0])
    })
  }

  it('never mentions a tree before there is one', () => {
    const L = lesson('ABRACADABRA')
    const firstTree = L.F.findIndex(f => /tree/.test(f.cap + f.why))
    const built = L.F.findIndex(f => f.ph === 2)
    expect(firstTree).toBeGreaterThanOrEqual(built)
  })
})

describe('captions say true things', () => {
  it('explains equal-length codes without calling a letter rare', () => {
    for (const text of ['hello', 'pizza', 'aaab', 'abcd', 'I love cs']) {
      const L = lesson(text)
      const why = L.F.filter(f => f.ph === 3).at(-1)!
      expect(why.cap).toBe('Every letter ended up equally deep.')
      expect(why.why).not.toMatch(/less often|rare/)
    }
  })

  it('says “two letters, one bit each” only when there are two letters', () => {
    expect(lesson('aaab').F.filter(f => f.ph === 3).at(-1)!.why).toMatch(/only two different letters/)
    expect(lesson('hello').F.filter(f => f.ph === 3).at(-1)!.why).not.toMatch(/only two/)
  })

  it('names the pieces a new piece waits behind', () => {
    expect(lesson('ABRACADABRA').F.find(f => f.verb === 'Put it back in line')!.why)
      .toBe('It stands behind “B” and “R”, which also weigh 2 and were waiting first.')
  })

  it('counts the saving correctly', () => {
    expect(lesson('ABRACADABRA').F.find(f => f.view === 'compare')!.cap).toBe('88 bits became 23. That is 74% smaller.')
  })

  it('keeps the bit row free of letter gaps until decoding finds them (the claim the decode step makes)', () => {
    const start = lesson('ABRACADABRA').F.find(f => f.view === 'decode')!
    expect(start.cap).toMatch(/only the bits and the tree/)
    expect(start.dec).toBe(0)
  })
})

describe('flipping bits', () => {
  const L = lesson('ABRACADABRA')
  it('reports a same-length swap as one wrong letter', () => {
    const r = flipReport(L, new Set([3]))
    expect(r.cap).toBe('Now it reads “ARRACADABRA”: 1 letter is wrong.')
    expect(r.why).toMatch(/^Only that letter changed/)
  })

  it('counts only letters whose bits changed, and says when the codes realign', () => {
    const M = lesson('MISSISSIPPI')
    const r = flipReport(M, new Set([0]))
    expect(decode(M, flipBits(M.bits, new Set([0]))).join('')).toBe('SSSISSISSIPPI')
    expect(r.wrong).toBe(3)
    expect(r.why).toMatch(/^The damage stopped/)
  })

  it('notices bits left over partway down the tree', () => {
    const last = new Set([L.bits.length - 1])
    expect(spans(L, flipBits(L.bits, last)).left).toBeGreaterThanOrEqual(0)
    expect(flipReport(L, last).why).toMatch(/^The bits ran out/)
  })
})

describe('practice', () => {
  for (const [word, secret] of PRACTICE) {
    it(`builds ${word} with every pick asked, then decodes ${secret}`, () => {
      const L = lesson(word, secret)
      expect(L.F.every(f => f.ph === PRACTICE_PART)).toBe(true)
      expect(L.F.filter(f => f.ask === 'merge')).toHaveLength(L.m - 1)
      expect(L.F.filter(f => f.ask === 'bit')).toHaveLength(L.bits.length)
      expect(decode(L, L.bits).join('')).toBe(secret)
      expect(L.F.at(-1)!.cap).toBe(`The secret word is “${secret}”!`)
    })
  }

  it('has a name for every part', () => {
    expect(PARTS[PRACTICE_PART]).toBe('Practice')
  })
})

describe('checking a message', () => {
  it('tidies pasted punctuation and spaces', () => {
    expect(checkMessage('  it’s   “ok” ')).toEqual({ text: 'it\'s "ok"', error: '' })
  })

  it('refuses what the picture cannot show', () => {
    expect(checkMessage('').error).toMatch(/Type a message/)
    expect(checkMessage('aaaa').error).toMatch(/two different/)
    expect(checkMessage('hi 😀').error).toMatch(/Emoji/)
    expect(checkMessage('abcdefghijk').error).toMatch(new RegExp(`${MAX_SYMBOLS} different`))
    expect(checkMessage('ab'.repeat(13)).error).toMatch(/24 characters/)
  })
})
