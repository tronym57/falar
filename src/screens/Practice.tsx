import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { motion } from 'motion/react'
import { StreakLine } from '../components/Streak'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import type { Exercise } from '../content/types'
import { db, type PracticeSession } from '../db'
import { AnswerDiff, isSlip, isTyped, okNote } from '../components/AnswerDiff'
import { WhyWrong } from '../components/WhyWrong'
import { ExerciseView, needsKeyboard, type Answer } from '../components/Exercises'
import { audio } from '../audio'
import { CHIME_MS, playChime } from '../chime'
import { PASS_MARK, logAttempt, markStepDone, saveScore } from '../progress'
import { unitSteps } from '../units'
import { PARTS, partOf, rng, scoreByPart, wordQuestions } from '../test'
import { addGrammarMistake, cardFaces, markKnown, markTricky } from '../review'
import { useToast } from '../toast'
import { newRound } from '../rounds'
import { pairOnScreen, phraseTips, translationOf } from '../translation'
import { stepLabel } from '../grammarForms'
import { wordOf, wordQuestionKind } from '../tricky'
import { allFirstTry, inParts, nextPart } from '../parts'

/**
 * exercises: a unit's exercise step (wrong answers come back at the end)
 * check:     the unit check (one pass, 80% to pass)
 * drill:     practise a grammar topic (wrong answers come back)
 * test:      a mixed test from the Practice tab (one pass, score per part)
 * lesson:    practise a reading step right after it; 80% marks the step done
 */
export type Mode = 'exercises' | 'check' | 'drill' | 'test' | 'lesson' | 'reading'

type Props = {
  sessionKey: string
  /** Fixed questions; or leave out and give `nextRound` to draw a new set each time. */
  items?: Exercise[]
  /** Builds a fresh round (used to start, and for "Practise again"). */
  nextRound?: () => Promise<Exercise[]>
  mode: Mode
  unit?: number // for exercises/check/lesson: marks the step done
  step?: string // for lesson: the reading step being practised
  closeTo: string
  /** Optional main button on the results screen, e.g. on to the next grammar topic. */
  next?: { to: string; label: string }
}

/**
 * Runs a list of exercises. Position is saved after every answer, so closing the app
 * returns you to the same exercise.
 */
export default function Practice({ sessionKey, items: fixed, nextRound, mode, unit, step, closeTo, next: nextTopic }: Props) {
  const toast = useToast()
  const route = useLocation().pathname
  const [items, setItems] = useState<Exercise[]>(fixed ?? [])
  const byId = Object.fromEntries(items.map(x => [x.id, x])) as Record<string, Exercise>
  const requeue = mode === 'exercises' || mode === 'drill' || mode === 'lesson'
  // iOS only opens the keyboard from a tap: Continue focuses this, and the next question's field takes over.
  const keeper = useRef<HTMLInputElement>(null)
  // A generated drill keeps its whole pool, so "Practise again" draws a new round from it.
  const pool = useRef<{ items: Exercise[]; size: number } | null>(null)

  const [session, setSession] = useState<PracticeSession | null>(null)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [more, setMore] = useState<'saving' | null>(null) // "Practise this more" is saving
  const [finished, setFinished] = useState<{ score: number; firstTry: Record<string, boolean> } | null>(null)
  const [partDone, setPartDone] = useState<{ right: number; total: number } | null>(null) // break screen between parts
  const [turn, setTurn] = useState(0) // one per question shown, so the same question coming back starts fresh

  const start = async (fresh = false) => {
    const saved = await db.sessions.get(sessionKey)
    if (saved?.pool?.length) pool.current = { items: saved.pool, size: saved.total }
    let s = fresh ? undefined : saved
    // Resume the saved round; start a new one if there's none, or its questions no longer exist.
    let list = s?.items?.length ? s.items : fixed ?? []
    const valid = (xs: Exercise[]) => !!s?.queue.length && s.queue.every(id => xs.some(x => x.id === id))
    if (!s || !valid(list)) {
      list = nextRound ? await nextRound() : pool.current ? await newRound(pool.current.items, pool.current.size) : fixed ?? []
      s = { key: sessionKey, queue: list.map(x => x.id), total: list.length, firstTry: {}, startedAt: new Date().toISOString(), items: list, pool: pool.current?.items, route }
      await db.sessions.put(s)
    }
    // More than 20 questions: run them in parts, with a break in between.
    const split = inParts(s)
    if (split !== s) { s = split; await db.sessions.put(s) }
    setItems(list)
    setPartDone(null)
    setAnswer(null)
    setFinished(null)
    setSession(s)
  }

  // A replay waiting for the chime; cancelled when you move on or leave.
  const replayTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(replayTimer.current), [])
  useEffect(() => {
    start().catch(e => toast(`Couldn't load your progress: ${e.message}`, 'error'))
    return () => audio.stop()
  }, [sessionKey]) // eslint-disable-line react-hooks/exhaustive-deps -- once per session

  if (finished) {
    return <Results mode={mode} unit={unit} step={step} items={items} closeTo={closeTo} next={nextTopic} {...finished} onRetry={() => start(true)} />
  }
  if (!session) return <main className="screen"><p className="muted">Loading…</p></main>
  if (partDone) {
    const done = (session.part ?? 2) - 1
    return (
      <main className="screen">
        <h1>Part {done} of {session.parts} done ✓</h1>
        <div className="card text-center">
          <p className="part-score"><b>{partDone.right}</b> of {partDone.total}</p>
          <p className="muted">right on the first try</p>
          <div className="part-dots" aria-label={`${done} of ${session.parts} parts done`}>
            {Array.from({ length: session.parts ?? 0 }, (_, i) => <span key={i} className={i < done ? 'on' : ''} />)}
          </div>
        </div>
        <button className="btn btn-primary btn-block btn-big" onClick={() => setPartDone(null)}>Start part {session.part} ›</button>
        <Link className="btn btn-tonal btn-block btn-big" to={closeTo} style={{ textDecoration: 'none' }}>Take a break</Link>
        <p className="small muted text-center mt-2">Your place is saved. Part {session.part} is waiting under “Pick up where you stopped” on Home.</p>
      </main>
    )
  }

  const current = byId[session.queue[0]]
  const remaining = new Set(session.queue).size
  const progress = (session.total - remaining) / session.total
  // After every question was answered once, the missed ones come back until they're right.
  const again = current.id in session.firstTry
  const fixing = Object.keys(session.firstTry).length >= session.total

  const onAnswer = (a: Answer) => {
    setAnswer(a)
    setMore(null)
    logAttempt(unit ?? -1, mode, current.id, a.result.ok, a.given).catch(() => {})
    // A missed grammar question also comes back in the daily review.
    if (!a.result.ok && partOf(current) === 'grammar') addGrammarMistake(current).catch(() => {})
    // A soft chime when it's right; any replay below waits for it, so the two don't overlap.
    const chimed = a.result.ok && playChime()
    const clip = clipOf(current)
    if (!clip) return
    if (chimed) replayTimer.current = window.setTimeout(() => audio.play(clip), CHIME_MS)
    else audio.play(clip)
  }

  // "Practise this more": the word joins the review as tricky; in a round with retries,
  // two questions on it in other forms come at the end of this one too. Then straight on to the next question.
  const word = wordOf(current)
  const practiseMore = async () => {
    if (!word || more !== null) return
    keepKeyboard(session)
    setMore('saving')
    try {
      await markTricky(word)
      let base = session
      if (requeue) {
        const faces = cardFaces(await db.customWords.toArray())
        const face = faces[word.id]
        const kind = wordQuestionKind(current)
        const extra = face ? wordQuestions([face, face, face], Object.values(faces).map(f => f.en), 'more', rng(Date.now()))
          .filter((x, i, xs) => !x.id.endsWith(`-${kind}`) && !(x.id in byId) && xs.findIndex(y => y.id === x.id) === i)
          .slice(0, 2) : []
        if (extra.length) {
          base = { ...session, queue: [...session.queue, ...extra.map(x => x.id)], total: session.total + extra.length, items: [...items, ...extra] }
          setItems(base.items!)
        }
      }
      toast(base === session ? 'Added to your review ✓' : 'Added ✓ It comes back at the end, and in your review.')
      await next(base)
    } catch (e) {
      setMore(null)
      toast(`Couldn't save this: ${(e as Error).message}`, 'error')
    }
  }

  // "I know this": the word leaves the review and the Vocabulary drill, and its other questions leave this round.
  const knowIt = async () => {
    if (!word || more !== null) return
    setMore('saving')
    try {
      await markKnown(word)
      const about = (id: string) => { const x = byId[id] ?? items.find(y => y.id === id); return !!x && wordOf(x)?.id === word.id }
      const [head, ...rest] = session.queue
      const kept = rest.filter(id => !about(id))
      const dropped = new Set(rest.filter(about)).size
      const base = { ...session, queue: [head, ...kept], total: session.total - dropped }
      toast("Got it. It won't come up again. You can bring it back from Vocabulary.")
      await next(base)
    } catch (e) {
      setMore(null)
      toast(`Couldn't save this: ${(e as Error).message}`, 'error')
    }
  }

  // On iPhone the keyboard only opens from a tap, so focus a hidden field now if the next question is typed.
  const keepKeyboard = (base: PracticeSession) => {
    const id = base.queue[1] ?? (answer && !answer.result.ok && requeue ? current.id : '')
    const upcoming = byId[id] ?? base.items?.find(x => x.id === id)
    if (upcoming && needsKeyboard(upcoming)) keeper.current?.focus({ preventScroll: true })
  }

  const next = async (base: PracticeSession = session) => {
    clearTimeout(replayTimer.current)
    keepKeyboard(base)
    try {
      const ok = answer!.result.ok
      const seen = current.id in base.firstTry || current.id in (base.earlier ?? {})
      const firstTry = seen ? base.firstTry : { ...base.firstTry, [current.id]: ok }
      const queue = base.queue.slice(1)
      if (!ok && requeue) queue.push(current.id)
      const s = { ...base, queue, firstTry, route, updatedAt: new Date().toISOString() }

      if (!queue.length && s.later?.length) {
        const n = nextPart(s)
        await db.sessions.put(n)
        setSession(n)
        setAnswer(null)
        setPartDone({ right: Object.values(firstTry).filter(Boolean).length, total: Object.keys(firstTry).length })
        return
      }
      if (!queue.length) {
        const all = allFirstTry(s)
        const score = Object.values(all).filter(Boolean).length / Math.max(1, Object.keys(all).length)
        if (unit !== undefined && (mode === 'exercises' || mode === 'check')) await markStepDone(unit, mode, score)
        if (unit !== undefined && mode === 'lesson' && step) await (score >= PASS_MARK ? markStepDone : saveScore)(unit, step, score)
        if (mode === 'reading' && step) await markStepDone(-1, step, score)
        await db.sessions.delete(sessionKey)
        setFinished({ score, firstTry: all })
        return
      }
      await db.sessions.put(s)
      setSession(s)
      setAnswer(null)
      setTurn(t => t + 1)
    } catch (e) {
      toast(`Couldn't save your progress: ${(e as Error).message}`, 'error')
    }
  }

  return (
    <main className="screen practice">
      <input ref={keeper} className="keyboard-keeper" aria-hidden="true" tabIndex={-1} />
      <div className="practice-head">
        <Link className="btn btn-ghost btn-circle btn-sm text-xl" to={closeTo} aria-label="Close (progress is saved)">✕</Link>
        <div className="run-bar"><motion.div className="run-fill" initial={false} animate={{ width: `${progress * 100}%` }} transition={{ type: 'spring', stiffness: 180, damping: 26 }} /></div>
        {session.parts && <span className="muted count part-tag">Part {session.part}/{session.parts}</span>}
        <span className="muted count">{fixing ? `${remaining} to fix` : `${Math.min(Object.keys(session.firstTry).length + 1, session.total)}/${session.total}`}</span>
      </div>

      {/* The next question slides in from the right. */}
      <motion.div key={current.id + ':' + turn} data-exercise={current.id} data-session={sessionKey} initial={{ opacity: 0, x: 28 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}>
        {again ? <p className="again-tag">🔁 Once more: you missed this one earlier</p> : stepLabel(current.id) && <p className="step-tag">{stepLabel(current.id)}</p>}
        <ExerciseView ex={current} locked={!!answer} onAnswer={onAnswer} />
        {answer && isTyped(current) && <AnswerDiff answer={answer} clip={clipOf(current)} />}
      </motion.div>

      {answer && (() => {
        const ok = answer.result.ok
        const slip = isSlip(current, answer)
        // The meaning, after every answer, unless the screen already shows both languages.
        // When the correct answer is that same sentence, one line says both.
        const t = translationOf(current)
        const same = t && t.pt === answer.result.expected
        const tips = phraseTips(word?.id)
        const points = [
          okNote(current, answer),
          // Typed answers show the correct one in the answer box instead.
          // Gap texts and tables mark each gap in place instead.
          !ok && !isTyped(current) && !inPlace(current) && <>Correct answer: <b lang="pt-PT">{answer.result.expected}</b>{same && <> = {t.en}</>}</>,
          !ok && current.why && <>💡 {current.why}</>,
          !ok && answer.result.note,
          t && !pairOnScreen(current) && !(same && !ok && !isTyped(current)) && <><b lang="pt-PT">{t.pt}</b> = {t.en}</>,
          tips?.note,
          tips?.when && <><span className="muted">When:</span> {tips.when}</>,
        ].filter(Boolean)
        return (
          <motion.div className={'feedback ' + (ok ? (slip ? 'ok slip' : 'ok') : 'bad')} role="status" initial={{ y: '100%' }} animate={{ y: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 36 }}>
            <b>{ok ? (slip ? 'Right, but check the spelling' : 'Correct! ✓') : 'Not quite'}</b>
            {points.length > 0 && <ul className="fb-points">{points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
            {!ok && isTyped(current) && <WhyWrong key={turn} task={taskOf(current)} given={answer.given} expected={answer.result.expected} />}
            <button className={'btn btn-block btn-big ' + (ok ? 'btn-success' : 'btn-miss')} onClick={() => next()}>Continue</button>
            {/* Only after a right answer: a wrong one comes back anyway. */}
            {word && ok && (
              <div className="word-actions">
                <button className="btn btn-ghost btn-sm practise-more" disabled={more !== null} onClick={practiseMore}>
                  {more === null ? '🔁 Practise more' : 'Saving…'}
                </button>
                <button className="btn btn-ghost btn-sm practise-more" disabled={more !== null} onClick={knowIt}>
                  ✓ I know this
                </button>
              </div>
            )}
          </motion.div>
        )
      })()}
    </main>
  )
}

/** Questions that show the right answer next to each of your entries. */
const inPlace = (ex: Exercise) => ex.type === 'gap-text' || ex.type === 'verb-table'

/** Hear the Portuguese with every answer: the clip of a listening question, or the recorded phrase or word asked about. */
function clipOf(ex: Exercise) {
  const recorded = wordOf(ex)?.id
  return ex.type === 'listen-choose' ? ex.audio ?? ex.id
    : ex.type === 'speak' ? ex.audio // hear the model answer
      : ex.type === 'dictation' || ex.type === 'listen-pick' || ex.type === 'listen-gap' ? ex.audio
        : recorded && !recorded.startsWith('my-') ? recorded : null
}

type ResultsProps = { mode: Mode; unit?: number; step?: string; items: Exercise[]; closeTo: string; next?: { to: string; label: string }; score: number; firstTry: Record<string, boolean>; onRetry: () => void }

function Results({ mode, unit, step, items, closeTo, next, score, firstTry, onRetry }: ResultsProps) {
  const navigate = useNavigate()
  const toast = useToast()
  const pct = Math.round(score * 100)
  const passed = score >= PASS_MARK
  const missed = items.filter(x => firstTry[x.id] === false)
  const i = unitSteps.findIndex(s => s.slug === (mode === 'lesson' ? step : mode))
  const nextReady = mode === 'exercises' || mode === 'lesson' ? unitSteps.slice(i + 1).find(s => s.ready) : undefined
  const stepTitle = unitSteps[i]?.title
  const byPart = mode === 'test' ? scoreByPart(items, firstTry) : null

  const title = { exercises: 'Exercises done ✓', check: passed ? 'Passed! 🎉' : 'Not yet', drill: 'Practice done ✓', test: 'Test done ✓', reading: 'Questions done ✓', lesson: passed ? 'Lesson complete ✓' : 'Almost there' }[mode]

  return (
    <main className="screen">
      <h1>{title}</h1>
      <div className="card text-center">
        <div className="radial-progress text-primary score-ring mb-3 mx-auto" style={{ '--value': pct } as CSSProperties} role="progressbar" aria-valuenow={pct}>{pct}%</div>
        <p className="muted">
          {mode === 'check'
            ? passed ? `Unit ${unit} is complete.` : `You need ${Math.round(PASS_MARK * 100)}% to pass. Review the answers below and try again.`
            : mode === 'lesson'
              ? passed ? `${stepTitle} is marked as done.` : `Get ${Math.round(PASS_MARK * 100)}% to complete ${stepTitle}, or mark it as done yourself.`
              : 'Right on the first try.'}
        </p>
        <StreakLine />
      </div>

      {byPart && (
        <div className="sect">
          <h2>By part</h2>
          {PARTS.filter(p => byPart[p.id]).map(p => {
            const r = byPart[p.id]!
            const v = Math.round((r.right / r.total) * 100)
            return (
              <div key={p.id} className="part-row">
                <div className="row"><span>{p.title}</span><span className={v < 70 ? 'text-miss' : 'muted'}>{r.right}/{r.total} · {v}%</span></div>
                <progress className={'progress ' + (v < 70 ? 'progress-miss' : 'progress-primary')} value={v} max={100} />
              </div>
            )
          })}
        </div>
      )}

      {missed.length > 0 && (
        <div className="sect">
          <h2>To review</h2>
          {missed.map(x => <p key={x.id} className="missed">{describe(x)}</p>)}
        </div>
      )}

      {mode === 'check' && !passed && <button className="btn btn-primary btn-block btn-big" onClick={onRetry}>Try the check again</button>}
      {mode === 'lesson' && !passed && (
        <>
          <button className="btn btn-primary btn-block btn-big" onClick={onRetry}>Practise again</button>
          <button className="btn btn-tonal btn-block btn-big" onClick={async () => {
            try {
              await markStepDone(unit!, step!, score)
              toast(`${stepTitle} marked as done ✓`)
              navigate(nextReady ? `/unit/${unit}/${nextReady.slug}` : `/unit/${unit}`)
            } catch (e) { toast(`Couldn't save: ${(e as Error).message}`, 'error') }
          }}>Mark as done anyway</button>
        </>
      )}
      {nextReady && unit !== undefined && (mode !== 'lesson' || passed) && (
        <button className="btn btn-primary btn-block btn-big" onClick={() => navigate(`/unit/${unit}/${nextReady.slug}`)}>Next: {nextReady.title} ›</button>
      )}
      {(mode === 'exercises' || mode === 'drill' || mode === 'reading' || (mode === 'lesson' && passed)) && <button className="btn btn-tonal btn-block btn-big" onClick={onRetry}>Practise again</button>}
      {mode === 'test' && <button className="btn btn-primary btn-block btn-big" onClick={() => navigate('/practice')}>New test</button>}
      {next
        ? <Link className="btn btn-primary btn-block btn-big" to={next.to} style={{ textDecoration: 'none' }}>{next.label} ›</Link>
        : <Link className="btn btn-tonal btn-block btn-big" to={closeTo} style={{ textDecoration: 'none' }}>Done</Link>}
    </main>
  )
}

/** The task in words, for Gemini's "Why?". */
function taskOf(x: Exercise) {
  switch (x.type) {
    case 'translate': return `Translate into Portuguese: ${x.en}`
    case 'sentence-builder': return `Build the sentence in Portuguese: ${x.en}`
    case 'conjugation': return `Conjugate ${x.verb} for ${x.person}`
    case 'gap-fill': return `Fill the gap: ${x.pt} (${x.en})`
    case 'listen-gap': return `Listen and fill the gap: ${x.pt}`
    case 'dictation': return 'Write the Portuguese sentence you hear'
    default: return 'Answer in Portuguese'
  }
}

/** One-line summary of an exercise and its answer, for the review list. */
function describe(x: Exercise) {
  switch (x.type) {
    case 'listen-choose': return `${x.pt} → ${x.options[x.answer]}`
    case 'choose': return `${x.prompt} → ${x.options[x.answer]}`
    case 'gap-fill': return `${x.pt.replace('___', x.answers[0])} (${x.en})`
    case 'sentence-builder': return `${x.en} → ${x.answer}`
    case 'translate': return `${x.en} → ${x.answers[0]}`
    case 'conjugation': return `${x.verb}, ${x.person} → ${x.answers[0]}`
    case 'verb-table': return `${x.verb}: ${x.answers.join(', ')}`
    case 'dictation': return `🎧 ${x.answers[0]}`
    case 'listen-pick': return `🎧 ${x.options[x.answer]}`
    case 'listen-gap': return `🎧 ${x.pt.replace('___', x.answers[0])}`
    case 'speak': return `${x.prompt} → ${x.pt}`
    case 'read-choose': return `${x.title}: ${x.question} → ${x.options[x.answer]}`
    case 'listen-dialogue': return `${x.title}: ${x.question} → ${x.options[x.answer]}`
  }
}
