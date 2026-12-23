import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import type { CaptureManifest, Job } from '../shared.ts'

const origin = new URL(process.argv[2] || 'http://127.0.0.1:8180')
if (origin.protocol !== 'https:' && origin.hostname !== '127.0.0.1') throw new Error('Use HTTPS for a remote check.')
if (!origin.pathname.endsWith('/')) origin.pathname += '/'
const started = Date.now()
const elapsed = () => Math.round((Date.now() - started) / 1000)
const request = (path: string, options?: RequestInit) =>
  fetch(new URL(path.slice(1), origin), { signal: AbortSignal.timeout(25000), redirect: 'error', ...options })
const page = await request('/')
assert.equal(page.status, 200)
assert.match(await page.text(), /id="root"/)
const base = '/api/jobs'
const sessions = await Promise.all([0, 1].map(async () => {
  const response = await request(base)
  assert.equal(response.status, 200)
  const header = response.headers.get('set-cookie')!
  assert.match(header, /;\s*Secure/i)
  await response.json()
  return header.split(';')[0]
}))
assert.notEqual(sessions[0], sessions[1])

let available = Infinity
let swap = 0
async function sample() {
  if (process.platform !== 'linux' || origin.hostname !== '127.0.0.1') return
  const mem = await readFile('/proc/meminfo', 'utf8')
  const mib = (name: string) => Math.round(Number(mem.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'))![1]) / 1024)
  available = Math.min(available, mib('MemAvailable'))
  swap = Math.max(swap, mib('SwapTotal') - mib('SwapFree'))
}
await sample()
const sampling = setInterval(() => void sample(), 2000)

async function check(url: string, i: number) {
  const headers = { cookie: sessions[i] }
  const other = { cookie: sessions[1 - i] }
  const response = await request(base, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ url }),
  })
  assert.equal(response.status, 202, `${url}: HTTP ${response.status}`)
  const job = await response.json() as Job
  const path = `${base}/${job.id}`
  assert.equal((await request(path, { headers: other })).status, 404)
  let stage = ''
  while (elapsed() < 600) {
    const detail = await request(path, { headers })
    assert.equal(detail.status, 200)
    const current = await detail.json() as Job
    if (stage !== current.stage) console.log(`${elapsed()}s ${url} ${current.stage}`)
    stage = current.stage
    if (stage === 'failed') throw new Error(`${url}: ${current.error}`)
    if (stage === 'completed') break
    await delay(2000)
  }
  assert.equal(stage, 'completed')
  const capturePath = `${path}/captures`
  assert.equal((await request(capturePath, { headers: other })).status, 404)
  const captures = await (await request(capturePath, { headers })).json() as CaptureManifest
  assert.ok(captures.images.length > 0)
  for (const image of captures.images) {
    const endpoint = `${path}/${image.file}`
    assert.equal((await request(endpoint, { headers: other })).status, 404)
    const screenshot = await request(endpoint, { headers })
    assert.equal(screenshot.status, 200)
    const metadata = await sharp(Buffer.from(await screenshot.arrayBuffer())).metadata()
    assert.equal(metadata.format, 'jpeg')
    assert.equal(metadata.width, 1440)
    assert.equal(metadata.height, 810)
  }
  console.log(`${url} browser screenshots: ${captures.images.length} from ${captures.url}`)
  const range = await request(`${path}/video.mp4`, { headers: { ...headers, range: 'bytes=0-99' } })
  assert.equal(range.status, 206)
  assert.equal((await range.arrayBuffer()).byteLength, 100)
  for (const name of ['video.mp4', 'poster.png', 'caption.txt']) {
    const endpoint = `${path}/${name}?download`
    assert.equal((await request(endpoint, { headers: other })).status, 404)
    const download = await request(endpoint, { headers })
    assert.equal(download.status, 200)
    assert.ok(download.headers.get('content-disposition')?.includes(name))
    const size = (await download.arrayBuffer()).byteLength
    assert.ok(size > 0)
    console.log(`${url} ${name}: ${size} bytes`)
  }
  assert.ok(Date.now() - started < 600000)
  console.log(`Passed ${url} in ${elapsed()}s including downloads`)
}

const targets = process.argv.slice(3)
if (targets.length && targets.length !== 2) throw new Error('Specify two public websites for the deployment check.')
const results = await Promise.allSettled((targets.length ? targets :
  ['https://cn.vuejs.org/', 'https://www.rust-lang.org/']).map(check))
clearInterval(sampling)
if (Number.isFinite(available)) console.log(`System: min available ${available} MiB, peak swap used ${swap} MiB (2s samples)`)
for (const result of results) {
  if (result.status === 'rejected') {
    console.error(result.reason)
    process.exitCode = 1
  }
}
