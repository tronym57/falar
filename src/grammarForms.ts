// Conjugation tables in grammar topics (first column "Person"): their forms, the clip for each row,
// and the first two steps of practising them: pick the right form for each person, then write them all.
import type { Exercise, GrammarTopic } from './content/types'

export type Form = { person: string; gloss: string; pronoun: string; form: string; clip: string }
export type Conjugation = { verb: string; forms: Form[] }

/** The topic's conjugation table, if it has one. Clip ids match scripts/content.mjs (formRows). */
export function conjugationOf(t: GrammarTopic): Conjugation | null {
  const table = t.sections.find(s => s.type === 'table' && s.head[0] === 'Person')
  if (!table || table.type !== 'table') return null
  return {
    verb: table.head[1],
    forms: table.rows.map(([cell, form], i) => {
      const m = cell.match(/^([^(]*?)\s*(?:\((.*)\))?$/)
      const person = (m?.[1] ?? cell).trim()
      return { person, gloss: m?.[2] ?? '', pronoun: person.split(/[ ,]/)[0], form, clip: `${t.id}-f${i}` }
    }),
  }
}

export const PICK = 'form-pick-'
export const WRITE = 'form-write-'

/** Step 1: one question per person, all the forms as options. Step 2: type the whole table. */
export function formSteps(t: GrammarTopic): { pick: Exercise[]; write: Exercise } | null {
  const c = conjugationOf(t)
  if (!c) return null
  const all = c.forms.map(f => f.form)
  const pick = c.forms.map((f, i): Exercise => ({
    id: `${PICK}${t.id}-${i}`, type: 'gap-fill', part: 'grammar',
    pt: `${f.pronoun} ___`, en: `${c.verb}, ${f.person}${f.gloss ? ` (${f.gloss})` : ''}`,
    answers: [f.form], options: all,
    why: `${f.person}: ${f.form}. The full table: ${c.forms.map(x => `${x.pronoun} ${x.form}`).join(', ')}.`,
  }))
  const write: Exercise = { id: `${WRITE}${t.id}`, type: 'verb-table', part: 'grammar', verb: c.verb, persons: c.forms.map(f => f.person), answers: all }
  return { pick, write }
}

/** Label above a step question in practice, or null for an ordinary question. */
export function stepLabel(id: string) {
  if (id.startsWith(PICK)) return 'Step 1 of 3 · Pick the right form'
  if (id.startsWith(WRITE)) return 'Step 2 of 3 · Write all the forms'
  return null
}
