import Dexie, { type EntityTable } from 'dexie'

/** A finished (or scored) unit step. */
export type StepProgress = {
  key: string // `${unit}:${step}`
  unit: number
  step: string
  done: boolean
  score?: number // 0–1, first-try correct share (exercises, check)
  bestScore?: number
  updatedAt: string
}

/** An exercise run in progress, so closing the app returns you to the same exercise. */
export type PracticeSession = {
  key: string // `${unit}:${step}`
  queue: string[] // exercise ids still to do, current first
  total: number
  firstTry: Record<string, boolean> // exercise id → right on the first try?
  startedAt: string
  items?: import('./content/types').Exercise[] // this round's questions
  pool?: import('./content/types').Exercise[] // generated drills: everything a new round can draw from
  route?: string // the screen it runs on, so Home can take you back to it
  updatedAt?: string // last answer
  // Long practices run in parts (see parts.ts): this part's number, how many, the ones to come, and what's done.
  part?: number
  parts?: number
  later?: string[][]
  earlier?: Record<string, boolean>
  earlierTotal?: number
}

export type Attempt = {
  id?: number
  unit: number
  step: string
  exerciseId: string
  correct: boolean
  answer: string
  at: string
}

/** A word or phrase in spaced repetition. `fsrs` is the ts-fsrs Card (dates stay Date objects). */
export type ReviewCard = {
  id: string // content item id (u0-v01, u0-p03) or my-… for your own words
  unit: number // -1 for your own words
  fsrs: import('ts-fsrs').Card
  addedAt: string
  introducedAt?: string // first time it was shown in a review
  ex?: import('./content/types').Exercise // grammar cards (gx:…): the question, as asked when you missed it
  tricky?: string // when you tapped "Practise this more": it comes up more until the review spaces it out
  known?: string // when you tapped "I know this": it no longer comes up in reviews or the Vocabulary drill
}

export type ReviewLog = { id?: number; cardId: string; rating: number; at: string }

/** A word you added yourself. */
export type CustomWord = { id: string; pt: string; en: string; addedAt: string }

/** A reading text Gemini wrote for you (same shape as the bundled texts). */
export type AiText = import('./content/types').ReadingText & { topic: string; createdAt: string }

export const db = new Dexie('falar') as Dexie & {
  aiTexts: EntityTable<AiText, 'id'>
  progress: EntityTable<StepProgress, 'key'>
  sessions: EntityTable<PracticeSession, 'key'>
  attempts: EntityTable<Attempt, 'id'>
  cards: EntityTable<ReviewCard, 'id'>
  reviewLogs: EntityTable<ReviewLog, 'id'>
  customWords: EntityTable<CustomWord, 'id'>
  feedback: EntityTable<Feedback, 'id'>
}

db.version(1).stores({
  progress: 'key, unit',
  sessions: 'key',
  attempts: '++id, exerciseId, unit, at',
})
db.version(2).stores({
  cards: 'id, unit',
  reviewLogs: '++id, cardId, at',
  customWords: 'id, addedAt',
})
db.version(3).stores({
  aiTexts: 'id, createdAt',
})
db.version(4).stores({
  feedback: 'id, createdAt',
})

/** Feedback on a screen, waiting to be sent to the feedback Gist (see feedback.ts). Not part of the backup. */
export type Feedback = {
  id: string
  note: string
  image: string // JPEG data URL
  context: Record<string, unknown>
  createdAt: string
}

// Ask iOS to keep our data (granted for home-screen apps, per the spike).
navigator.storage?.persist?.().catch(() => {})
