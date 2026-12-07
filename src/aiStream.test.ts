import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { kv } from './kv'
import { STALL_MS, streamText } from './ai'

// A fake Gemini: `stream` decides how the live answer behaves; the whole-answer request always works.
type StreamMode = 'ok' | 'stall' | 'drop'
let mode: StreamMode = 'ok'
let calls: string[] = []

const sse = (texts: string[]) => texts.map(t => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] })}\n\n`).join('')

function fakeFetch(url: string, init: RequestInit = {}) {
  calls.push(url.includes('streamGenerateContent') ? 'stream' : 'whole')
  if (!url.includes('streamGenerateContent')) {
    return Promise.resolve(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'PT: Olá\nEN: Hello' }] } }] })))
  }
  if (mode === 'drop') return Promise.reject(new TypeError('Load failed'))
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      init.signal?.addEventListener('abort', () => c.error(new DOMException('Aborted', 'AbortError')))
      if (mode === 'ok') { c.enqueue(new TextEncoder().encode(sse(['PT: Bom ', 'dia']))); c.close() }
      // 'stall': nothing ever arrives
    },
  })
  return Promise.resolve(new Response(body))
}

const opts = (signal?: AbortSignal) => ({ system: 's', turns: [{ role: 'user' as const, text: 'q' }], signal, onText: vi.fn() })

beforeEach(() => {
  kv.set('falar.gemini.key', 'test-key-not-real')
  kv.set('falar.gemini.model', 'models/gemini-2.5-flash')
  calls = []
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('streamText', () => {
  it('streams the answer as it arrives', async () => {
    mode = 'ok'
    const o = opts()
    expect(await streamText(o)).toBe('PT: Bom dia')
    expect(o.onText).toHaveBeenLastCalledWith('PT: Bom dia')
    expect(calls).toEqual(['stream'])
  })

  it('a stuck answer gives up after a while and asks for the whole answer instead', async () => {
    mode = 'stall'
    vi.useFakeTimers()
    const o = opts()
    const p = streamText(o)
    await vi.advanceTimersByTimeAsync(STALL_MS + 10)
    expect(await p).toBe('PT: Olá\nEN: Hello')
    expect(o.onText).toHaveBeenLastCalledWith('PT: Olá\nEN: Hello')
    expect(calls).toEqual(['stream', 'whole'])
  })

  it('a dropped connection tries the whole answer once', async () => {
    mode = 'drop'
    expect(await streamText(opts())).toBe('PT: Olá\nEN: Hello')
    expect(calls).toEqual(['stream', 'whole'])
  })

  it('cancelling stops it without a second try', async () => {
    mode = 'stall'
    const ctl = new AbortController()
    const p = streamText(opts(ctl.signal))
    ctl.abort()
    await expect(p).rejects.toThrow()
    expect(calls).toEqual(['stream'])
  })
})
