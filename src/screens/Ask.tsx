import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useNavigate } from 'react-router-dom'
import { audio, useAudio } from '../audio'
import { useAi } from '../ai'
import { AiSetup } from '../components/AiSetup'
import { parseAnswer } from '../ask'
import { clearAsked, deleteAsked, sendAsk, setDraft, useAskState } from '../askLive'
import { addCustomWord } from '../review'
import { bpProblems } from '../bp'
import { db } from '../db'
import { useToast } from '../toast'

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N} ]/gu, '').trim()

/** Quick refinements, one tap each. */
const REFINE = ['More polite', 'More casual', 'Simpler', 'Another way to say it']

/**
 * Ask what to say: answers stream in live; each phrase can be played and saved to My words; any answer can be refined.
 * The questions and the answer being written live outside this screen (askLive), so leaving it doesn't lose them.
 */
export default function Ask() {
  const toast = useToast()
  const navigate = useNavigate()
  const { connected } = useAi()
  const { list, live, error, draft: q } = useAskState()
  useEffect(() => () => audio.stop(), [])

  const send = (question: string, to: string | null) => {
    if (live) { toast('Wait for this answer to finish first.'); return Promise.resolve(false) }
    return sendAsk(question, to)
  }

  const ask = async () => {
    const question = q.trim()
    if (!question) return toast('Type a situation, a question or a word first.')
    if (await send(question, null)) setDraft('')
  }

  const clear = () => {
    if (!confirm('Clear your questions here? Phrases you saved stay in My words.')) return
    clearAsked()
  }

  const remove = (id: string, q: string) => {
    if (live?.to === id) return toast('Wait for this answer to finish first.')
    if (!confirm(`Delete "${q}"? Phrases you saved stay in My words.`)) return
    deleteAsked(id)
    toast('Question deleted.')
  }

  const errorCard = (to: string | null) => error?.to === to && <p className="ask-error" role="alert">{error.text}</p>

  return (
    <main className="screen">
      {/* Back to where you opened it from; Home if the app was opened straight here. */}
      <div className="title-row">
        <button className="btn btn-ghost btn-circle btn-sm text-2xl text-primary -ml-2" aria-label="Back" onClick={() => (window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate('/')}>‹</button>
        <h1>Desenrasca</h1>
      </div>
      {!connected ? <AiSetup /> : (
        <form className="ask-form" onSubmit={e => { e.preventDefault(); ask() }}>
          <textarea className="textarea w-full ask-input" rows={2} value={q} onChange={e => setDraft(e.target.value)} placeholder="A situation, question or word"
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask() } }} />
          <button className="btn btn-primary btn-block btn-big" disabled={!!live}>
            {live?.to === null ? <><span className="loading loading-spinner loading-sm" /> Answering…</> : 'Help me say it'}
          </button>
          <p className="small muted">Your question goes to Google Gemini.</p>
        </form>
      )}
      {errorCard(null)}
      {live?.to === null && <section className="ask-answer"><Turn q={live.q} a={live.a} clip="ask-live" streaming /></section>}
      {list.map(x => (
        <section key={x.id} className="ask-answer">
          <Turn q={x.q} a={x.a} clip={`ask-${x.id}`} onDelete={() => remove(x.id, x.q)} />
          {(x.more ?? []).map((m, i) => <Turn key={i} q={m.q} a={m.a} clip={`ask-${x.id}-${i}`} refinement />)}
          {live?.to === x.id && <Turn q={live.q} a={live.a} clip={`ask-${x.id}-live`} refinement streaming />}
          {errorCard(x.id)}
          {connected && <Refine busy={!!live} onSend={text => send(text, x.id)} />}
        </section>
      ))}
      {list.length > 1 && <button className="btn btn-ghost btn-block mt-2" onClick={clear}>Clear all questions</button>}
      <p className="small muted ask-meaning">
        <b lang="pt-PT">Desenrasca</b> (from <i lang="pt-PT">desenrascar</i>): to get yourself out of a tricky spot with whatever you have. Very Portuguese: <i lang="pt-PT">“Eu desenrasco-me.”</i> = I'll manage.
      </p>
    </main>
  )
}

/** One question (or refinement) and its answer. */
function Turn({ q, a, clip: base, streaming, refinement, onDelete }: { q: string; a: string; clip: string; streaming?: boolean; refinement?: boolean; onDelete?: () => void }) {
  const toast = useToast()
  const { playing } = useAudio()
  const mine = useLiveQuery(() => db.customWords.toArray())
  const saved = new Set((mine ?? []).map(w => fold(w.pt)))
  const blocks = parseAnswer(a)
  const save = async (pt: string, en: string) => {
    try { await addCustomWord(pt, en); toast('Saved to My words ✓ It joins your daily review and Vocabulary training.') }
    catch (e) { toast(`Couldn't save it: ${(e as Error).message}`, 'error') }
  }
  return (
    <div className={refinement ? 'ask-turn ask-refined' : 'ask-turn'}>
      <div className="ask-q-row">
        <p className="ask-q">{refinement && <span className="muted">↳ </span>}{q}</p>
        {onDelete && <button className="btn btn-ghost btn-circle btn-sm ask-delete" aria-label={`Delete the question "${q}"`} onClick={onDelete}>✕</button>}
      </div>
      {!blocks.length && streaming && (
        <p className="ask-wait" role="status"><span className="loading loading-dots loading-md text-primary" /> Finding what to say…</p>
      )}
      {blocks.map((b, i) => {
        if (b.kind === 'note') return <p key={i} className="ask-note">💡 {b.text}</p>
        if (b.kind === 'text') return <p key={i} className="ask-text">{b.text}</p>
        const clip = `${base}-${i}`
        const done = !streaming || i < blocks.length - 1
        const br = done ? bpProblems(b.pt) : []
        const isSaved = saved.has(fold(b.pt))
        // Something you can say: a tile, with its two actions as round buttons beside it.
        return (
          <div key={i} className="ask-say">
            <div className="ask-say-text">
              <p className="ask-pt" lang="pt-PT">{b.pt}</p>
              {b.en && <p className="ask-en">{b.en}</p>}
              {br.length > 0 && <p className="small text-warning">⚠ This may be Brazilian: {br.join('; ')}</p>}
            </div>
            {done && (
              <div className="ask-actions">
                <button className={'btn btn-circle ask-icon' + (playing === clip ? ' playing' : '')} aria-label={playing === clip ? 'Playing' : `Listen: ${b.pt}`} onClick={() => audio.speak(clip, b.pt)}>{playing === clip ? '🔊' : '▶'}</button>
                {isSaved
                  ? <button className="btn btn-circle ask-icon saved" aria-label="Saved to My words" onClick={() => toast('Already in My words. Find it in the Vocab tab.')}>✓</button>
                  : <button className="btn btn-circle ask-icon" aria-label={`Save to practise: ${b.pt}`} onClick={() => b.en ? save(b.pt, b.en) : toast('This one has no English meaning to save it with.')}>＋</button>}
              </div>
            )}
          </div>
        )
      })}
      {streaming && blocks.length > 0 && <span className="loading loading-dots loading-sm text-primary" aria-label="Still writing" />}
    </div>
  )
}

/** Continue a question: one tap for the usual changes, or type a follow-up or more context. */
function Refine({ busy, onSend }: { busy: boolean; onSend: (text: string) => Promise<boolean> }) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const go = async (t: string) => {
    if (!t.trim()) return toast('Type what to add or change, or tap one of the suggestions.')
    if (await onSend(t.trim())) { setText(''); setOpen(false) }
  }
  if (!open) return <button className="btn btn-tonal btn-block ask-refine-open" onClick={() => setOpen(true)}>💬 Continue this question</button>
  return (
    <form className="ask-refine" onSubmit={e => { e.preventDefault(); go(text) }}>
      <div className="ask-chips">
        {REFINE.map(r => <button key={r} type="button" className="btn btn-tonal btn-xs rounded-full" disabled={busy} onClick={() => go(r)}>{r}</button>)}
      </div>
      <textarea className="textarea w-full ask-input" rows={2} value={text} onChange={e => setText(e.target.value)} autoFocus
        placeholder="Ask a follow-up, add context or ask for a change" onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(text) } }} />
      <div className="ask-refine-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancel</button>
        <button className="btn btn-primary btn-sm" disabled={busy}>{busy ? <><span className="loading loading-spinner loading-xs" /> Answering…</> : 'Send'}</button>
      </div>
    </form>
  )
}
