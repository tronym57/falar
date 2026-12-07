// Desenrasca's questions and the answer being written, kept outside the screen:
// leave the screen while Gemini answers and the answer still arrives and is saved; come back and it's there.
import { useSyncExternalStore } from 'react'
import { AiError, streamText } from './ai'
import { ASK_SYSTEM, contextTurns, loadAsked, saveAsked, threadTurns, type Asked } from './ask'

/** Live answer being written: to a new question (`to` null) or as a refinement of one (`to` its id). */
export type Live = { to: string | null; q: string; a: string }
export type AskState = { list: Asked[]; live: Live | null; error: { to: string | null; text: string } | null; draft: string }

let state: AskState = { list: loadAsked(), live: null, error: null, draft: '' }
let current: AbortController | null = null
const subs = new Set<() => void>()
const set = (patch: Partial<AskState>) => { state = { ...state, ...patch }; subs.forEach(f => f()) }

export function useAskState() {
  return useSyncExternalStore(l => { subs.add(l); return () => { subs.delete(l) } }, () => state)
}

/** What's typed in the question box, so it's still there after visiting another screen. */
export const setDraft = (draft: string) => set({ draft })

/** Ask something new (`to` null) or refine an answer (`to` its id). Resolves true when it worked. */
export async function sendAsk(question: string, to: string | null): Promise<boolean> {
  const target = to ? state.list.find(x => x.id === to) : undefined
  set({ error: null, live: { to, q: question, a: '' } })
  const ctl = new AbortController()
  current = ctl
  try {
    const turns = target ? threadTurns(target, question) : contextTurns(state.list, question)
    const a = await streamText({ system: ASK_SYSTEM, turns, signal: ctl.signal, onText: text => set({ live: { to, q: question, a: text } }) })
    // The list may have changed meanwhile (cleared); build on what it is now.
    const list = to
      ? state.list.map(x => x.id === to ? { ...x, more: [...(x.more ?? []), { q: question, a }] } : x)
      : [{ id: Date.now().toString(36), q: question, a, at: new Date().toISOString() }, ...state.list]
    saveAsked(list)
    set({ list, live: null })
    return true
  } catch (e) {
    set({ live: null, error: ctl.signal.aborted ? null : { to, text: e instanceof AiError ? e.message : `Something went wrong: ${(e as Error).message}` } })
    return false
  } finally {
    if (current === ctl) current = null
  }
}

/** Forget one question and its follow-ups. */
export function deleteAsked(id: string) {
  const list = state.list.filter(x => x.id !== id)
  saveAsked(list)
  set({ list, error: state.error?.to === id ? null : state.error })
}

/** Forget the questions here (and stop an answer being written). */
export function clearAsked() {
  current?.abort()
  saveAsked([])
  set({ list: [], live: null, error: null })
}
