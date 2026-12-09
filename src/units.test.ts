import { describe, expect, it } from 'vitest'
import { a1Content } from './content'
import { generateTest, lessonQuestions, PARTS, questionPool, rng, speakingQuestions } from './test'
import { matchWords, numberWords } from './speakMatch'
import { unitUnlocked } from './progress'
import type { StepProgress } from './db'

const units = Object.values(a1Content).sort((a, b) => a.n - b.n)

describe('units 0–4', () => {
  it('all five units are loaded', () => {
    expect(units.map(u => u.n)).toEqual([0, 1, 2, 3, 4])
  })

  for (const u of units) {
    it(`Unit ${u.n}: every lesson step builds its practice`, () => {
      expect(lessonQuestions(u, 'dialogue', 1)).toHaveLength(10)
      // Word steps practise every word once.
      expect(new Set(lessonQuestions(u, 'phrases', 1).map(x => x.id.split('-').slice(1, 3).join('-')))).toEqual(new Set(u.phrases.map(p => p.id)))
      expect(new Set(lessonQuestions(u, 'vocab', 1).map(x => x.id.split('-').slice(1, 3).join('-')))).toEqual(new Set(u.vocab.map(v => v.id)))
      expect(lessonQuestions(u, 'grammar', 1).length).toBeGreaterThanOrEqual(5)
      const speak = speakingQuestions(u)
      expect(speak.length).toBeGreaterThan(u.speaking.length) // prompts + role-play
      expect(speak.filter(x => x.type === 'speak' && x.cue).length).toBeGreaterThan(0)
    })
  }

  it('a mixed test over all units has every part', () => {
    const t = generateTest(units, PARTS.map(p => p.id), 30, 4)
    expect(new Set(t.map(x => x.part ?? 'sentences')).size).toBeGreaterThanOrEqual(6)
  })

  it('accepts either form of "dois / duas", and asks "alemão / alemã" one form at a time', () => {
    const say = questionPool(units, rng(1)).vocab.filter(x => x.type === 'translate')
    expect(say.find(x => x.id === 't-u3-v02-say')).toMatchObject({ answers: ['dois', 'duas'] })
    const de = say.find(x => x.id === 't-u1-v07-say')
    expect([{ en: 'German (a man)', answers: ['alemão'] }, { en: 'German (a woman)', answers: ['alemã'] }]).toContainEqual({ en: de?.type === 'translate' && de.en, answers: de?.type === 'translate' && de.answers })
  })

  it('says who a "you" phrase is for, and skips words that are the same in English', () => {
    const say = questionPool(units, rng(1)).vocab.filter(x => x.type === 'translate')
    expect(say.find(x => x.id === 't-u1-p01-say')).toMatchObject({ en: "What's your name? (to a friend)", answers: ['Como te chamas?'] })
    expect(say.find(x => x.id === 't-u1-p02-say')).toMatchObject({ en: "What's your name? (polite)" })
    expect(say.find(x => x.id === 't-u1-v06-say')).toBeUndefined() // Portugal = Portugal
  })
})

describe('spoken numbers', () => {
  it('writes numbers as Portuguese words', () => {
    expect([0, 15, 16, 19, 21, 48, 100].map(numberWords)).toEqual(['zero', 'quinze', 'dezasseis', 'dezanove', 'vinte e um', 'quarenta e oito', 'cem'])
    expect(numberWords(912)).toBe('nove um dois')
  })

  it('matches digits from speech recognition against words', () => {
    expect(matchWords('São quinze euros.', 'são 15 euros').score).toBe(1)
    expect(matchWords('Queria duas laranjas.', 'queria 2 laranjas').score).toBe(1)
    expect(matchWords('É o nove, um, dois, três.', 'é o 9123').score).toBe(1)
  })
})

describe('unitUnlocked', () => {
  const passed = (unit: number): StepProgress => ({ key: `${unit}:check`, unit, step: 'check', done: true, updatedAt: '' })
  it('opens a unit once the previous unit check is passed', () => {
    expect(unitUnlocked(0, [])).toBe(true)
    expect(unitUnlocked(1, [])).toBe(false)
    expect(unitUnlocked(1, [passed(0)])).toBe(true)
    expect(unitUnlocked(2, [passed(0)])).toBe(false)
  })
})
