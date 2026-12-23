import { randomUUID } from 'node:crypto'
import { fork } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import files from '@fastify/static'
import { z } from 'zod'
import { db, enqueue, getJob, getCaptures, history, jobs } from './db.ts'
import { addressBook, parseUrl } from './network.ts'
import { tracks, type Track } from '../shared.ts'

const input = z.object({
  url: z.string().min(1).max(2048),
  language: z.enum(['auto', 'en', 'zh']).default('auto'),
  music: z.enum(['auto', 'chill', 'driving', 'upbeat']).default('auto'),
})
const dev = process.argv.includes('--dev')
const production = process.env.NODE_ENV === 'production'
const serveUI = !dev && (!production || process.env.SERVE_UI === '1')
const api = Fastify({ bodyLimit: 4096 })
await api.register(cookie)
await api.register(files, { root: resolve(serveUI ? 'dist' : 'assets/music'), serve: serveUI, wildcard: false })
api.get('/health', async () => ({ ok: true }))
api.get('/api/music/:track', async (req, res) => {
  const { track } = req.params as { track: Track }
  if (!Object.hasOwn(tracks, track)) return res.code(404).send()
  return res.sendFile(`${track}-${tracks[track].bpm}bpm.wav`, resolve('assets/music'))
})

const uuid = z.uuid()
api.addHook('onRequest', async (req, res) => {
  if (!req.url.startsWith('/api/')) return
  res.header('Cache-Control', 'private, no-store')
  if (!uuid.safeParse(req.cookies.studio).success) {
    req.cookies.studio = randomUUID()
    res.setCookie('studio', req.cookies.studio, {
      httpOnly: true, sameSite: 'lax', secure: production, path: '/', maxAge: 30 * 86400,
    })
  }
})
api.get('/api/jobs', async req => ({
  jobs: history(req.cookies.studio!),
  translation: Boolean(process.env.MODEL_API_KEY || process.env.DASHSCOPE_API_KEY),
}))
api.post('/api/jobs', async (req, res) => {
  const result = input.safeParse(req.body)
  if (!result.success) return res.code(400).send({ error: 'Enter a valid website address.' })
  const owner = req.cookies.studio!
  const count = db.prepare('SELECT count(*) AS count FROM jobs WHERE owner=? AND created>?').get(owner, Date.now() - 3600000)
  if (Number(count!.count) >= 12) return res.code(429).send({ error: 'Hourly generation limit reached. Try again later.' })
  let url: URL
  try {
    url = parseUrl(result.data.url)
    await addressBook()(url)
  } catch {
    return res.code(400).send({ error: 'Enter a reachable public HTTP or HTTPS website.' })
  }
  const pending = db.prepare('SELECT count(*) AS count FROM jobs WHERE finished IS NULL').get()
  if (Number(pending!.count) >= 6) return res.code(429).send({ error: 'All video slots are busy. Try again shortly.' })
  return res.code(202).send(enqueue(owner, url.href, result.data))
})
api.get('/api/jobs/:id', async (req, res) => {
  const job = getJob((req.params as { id: string }).id, req.cookies.studio!)
  return job || res.code(404).send({ error: 'Video not found in this session.' })
})
api.get('/api/jobs/:id/captures', async (req, res) => {
  const { id } = req.params as { id: string }
  if (!getJob(id, req.cookies.studio!)) return res.code(404).send()
  return getCaptures(id, req.cookies.studio!)
})
api.get('/api/jobs/:id/:file', async (req, res) => {
  const { id, file } = req.params as { id: string; file: string }
  const job = getJob(id, req.cookies.studio!)
  if (!job) return res.code(404).send()
  if (/^shot-\d+\.jpg$/.test(file)) {
    if (!getCaptures(id, req.cookies.studio!)?.images.some(image => image.file === file)) return res.code(404).send()
  } else if (!['video.mp4', 'poster.png', 'caption.txt', 'strip.jpg'].includes(file) ||
      job.stage !== 'completed') return res.code(404).send()
  if (Object.hasOwn(req.query as object, 'download')) res.header('Content-Disposition', `attachment; filename="${file}"`)
  return res.sendFile(file, resolve(jobs, id))
})
api.setNotFoundHandler((req, res) => {
  if (serveUI && !req.url.startsWith('/api/')) return res.sendFile('index.html')
  return res.code(404).send({ error: 'Not found.' })
})
await api.listen({ port: Number(process.env.PORT || 4180), host: process.env.API_HOST || '127.0.0.1' })
process.send?.({ origin: api.listeningOrigin })
if (!production) {
  const child = fork(fileURLToPath(new URL('./worker.ts', import.meta.url)), [], { execArgv: [] })
  child.once('exit', () => process.exit(1))
  process.once('exit', () => child.kill())
  if (dev) {
    const vite = await (await import('vite')).createServer()
    await vite.listen()
    vite.printUrls()
  } else console.log(`Studio available at ${api.listeningOrigin}`)
}
