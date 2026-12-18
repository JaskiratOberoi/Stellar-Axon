// Minimal Chrome DevTools Protocol client for a page on a local debugging port.
import { writeFileSync } from 'node:fs'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export async function attach(port, match = () => true) {
  let targets
  for (let i = 0; i < 60; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
      if (targets.some((t) => t.type === 'page' && match(t))) break
    } catch {}
    await sleep(500)
  }
  const page = targets?.find((t) => t.type === 'page' && match(t))
  if (!page) throw new Error('No page on port ' + port)
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  let seq = 0
  const pending = new Map()
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id) } }
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })) })
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails))
    return r.result?.result?.value
  }
  const shotData = async (params = { format: 'png' }) => Buffer.from((await send('Page.captureScreenshot', params)).result.data, 'base64')
  const shot = async (file, params) => { writeFileSync(file, await shotData(params)); console.log('saved', file) }
  return { send, ev, shot, shotData, close: () => ws.close() }
}
