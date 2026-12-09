// The Portuguese sentence behind a question and its English meaning, shown after you answer
// ("Com licença = Excuse me"), so every answer also teaches what it means.
import type { Exercise } from './content/types'
import { a1Content } from './content'
import { verbs } from './verbs'
import { lookPairs } from './lookalikes'

type Pair = { pt: string; en: string }

/** Every recorded line with an English meaning: phrases, words, dialogue lines, verb and look-alike examples. */
const lines = [
  ...Object.values(a1Content).flatMap(u => [...u.phrases, ...u.vocab, ...u.dialogues.flatMap(d => d.lines)]),
  ...verbs.flatMap(v => v.examples),
  ...lookPairs.flatMap(p => p.words.flatMap(w => w.examples)),
]
const byId: Record<string, Pair> = Object.fromEntries(lines.map(x => [x.id, { pt: x.pt, en: x.en }]))
const key = (pt: string) => pt.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim()
const byPt: Record<string, Pair> = Object.fromEntries(lines.map(x => [key(x.pt), { pt: x.pt, en: x.en }]))

/** `null` when the question has no single Portuguese sentence (meanings, verb tables, reading). */
export function translationOf(ex: Exercise): Pair | null {
  switch (ex.type) {
    case 'dictation': case 'listen-gap': case 'listen-pick': case 'listen-choose':
      return byId[ex.audio ?? ex.id] ?? null
    // Role-play replies are dialogue lines; speaking prompts ("Say you didn't understand") are instructions,
    // so their meaning comes from the same sentence among the phrases, if it's there.
    case 'speak': return byId[ex.audio] ?? byPt[key(ex.pt)] ?? null
    case 'translate': return { pt: ex.answers[0], en: ex.en }
    case 'sentence-builder': return { pt: ex.answer, en: ex.en }
    case 'gap-fill': return ex.id.startsWith('form-pick-') ? null : { pt: ex.pt.replace(/_{2,}/, ex.answers[0]), en: ex.en }
    default: return null
  }
}

/** A key phrase's tips: its note and a situation to use it in. */
const phrases = Object.fromEntries(Object.values(a1Content).flatMap(u => u.phrases).map(p => [p.id, p]))
export const phraseTips = (id: string | undefined) => (id ? phrases[id] : undefined)

/** The question and the answer box already show both languages, so a "pt = en" line would only repeat them. */
export const pairOnScreen = (ex: Exercise) => ex.type === 'translate' || ex.type === 'sentence-builder' || ex.type === 'listen-choose'
