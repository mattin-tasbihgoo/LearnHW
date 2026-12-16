import type { Frame, Lesson } from './model'

/* ============================================================
 * Huffman Coding: small synthesized clicks, off until the student turns
 * them on. Counting ticks once per copy that lands, a join thumps, a 0
 * clicks lower than a 1, and reaching a letter chimes. The audio context
 * is made on the first sound, which always follows a click or key.
 * ============================================================ */

let context: AudioContext | null = null

export function blip(freq: number, length = 0.06, type: OscillatorType = 'triangle', delay = 0) {
  try {
    context ??= new AudioContext()
    const t = context.currentTime + delay
    const osc = context.createOscillator()
    const gain = context.createGain()
    osc.type = type
    osc.frequency.value = freq
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(0.1, t + 0.004)
    gain.gain.exponentialRampToValueAtTime(0.001, t + length)
    osc.connect(gain).connect(context.destination)
    osc.start(t)
    osc.stop(t + length)
  } catch {
    // No audio here: the lesson works the same without it.
  }
}

/** The sound for arriving at frame `f` by one step. */
export function stepSound(L: Lesson, f: Frame) {
  if (f.ph === 1 && f.hot.length) L.N[f.hot[0]].at.forEach((_, k) => blip(420 + k * 45, 0.07, 'triangle', 0.2 + k * 0.095))
  else if ((f.ph === 2 || f.ph === 6) && f.hot.length === 1) blip(130, 0.16, 'sine')
  else if (f.view === 'decode' && f.bit > 0 && f.cur !== L.root && f.cur !== null) {
    blip(L.bits[f.bit - 1] === '0' ? 420 : 630)
    if (L.N[f.cur].sym !== undefined) blip(940, 0.14, 'triangle', 0.1)
  } else blip(500, 0.04)
}
