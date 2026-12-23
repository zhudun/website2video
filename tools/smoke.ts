import assert from 'node:assert/strict'
import { fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { CaptureManifest, Job } from '../shared.ts'

await mkdir('out', { recursive: true })
const dir = await mkdtemp(resolve('out/smoke-'))
const env = { ...process.env, NODE_ENV: 'production', PORT: '0', API_HOST: '127.0.0.1', DATA_DIR: dir, KEEP_FAILED_OUTPUTS: '1' }
function start(name: string) {
  return fork(`server/${name}.ts`, [], { env, execArgv: [] })
}
async function stop(proc: ChildProcess | undefined) {
  if (proc && proc.exitCode === null && !proc.signalCode) {
    const stopped = once(proc, 'exit')
    proc.kill()
    await stopped
  }
}

const api = start('app')
let worker: ChildProcess | undefined
try {
  const [{ origin }] = await once(api, 'message', { signal: AbortSignal.timeout(40000) })
  const base = `${origin}/api/jobs`
  const session = await fetch(base)
  const header = session.headers.get('set-cookie')!
  assert.match(header, /Secure/i)
  const cookie = header.split(';')[0]
  await session.text()
  const response = await fetch(base, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ url: process.argv[2] || 'https://cn.vuejs.org', music: 'chill' }),
  })
  assert.equal(response.status, 202)
  const job = await response.json() as Job
  const url = `${base}/${job.id}`
  console.log('Output', dir, job.url)
  assert.equal((await fetch(url)).status, 404)
  worker = start('worker')
  let restarted = false
  let stage = ''
  while (Date.now() - job.created < 600000) {
    await delay(1000)
    const result = await (await fetch(url, { headers: { cookie } })).json() as Job
    if (result.stage !== stage) console.log(result.stage, result.progress)
    stage = result.stage
    if (stage === 'failed') throw new Error(result.error)
    if (stage === 'completed') break
    if (!restarted && stage === 'rendering') {
      await stop(worker)
      worker = start('worker')
      restarted = true
      console.log('Restarted worker during render.')
    }
  }
  assert.equal(stage, 'completed')
  assert.ok(restarted)
  assert.equal((await fetch(`${url}/captures`)).status, 404)
  const captures = await (await fetch(`${url}/captures`, { headers: { cookie } })).json() as CaptureManifest
  assert.ok(captures.images.length > 0)
  for (const image of captures.images) {
    const endpoint = `${url}/${image.file}`
    assert.equal((await fetch(endpoint)).status, 404)
    const screenshot = await fetch(endpoint, { headers: { cookie } })
    assert.equal(screenshot.status, 200)
    assert.match(screenshot.headers.get('content-type')!, /image\/jpeg/)
    assert.ok((await screenshot.arrayBuffer()).byteLength > 1000)
  }
  console.log('Retained source screenshots', captures.images.length, captures.url)
  for (const file of ['video.mp4', 'poster.png', 'caption.txt']) {
    const endpoint = `${url}/${file}?download`
    assert.equal((await fetch(endpoint)).status, 404)
    const download = await fetch(endpoint, { headers: { cookie } })
    assert.equal(download.status, 200)
    assert.ok(download.headers.get('content-disposition')?.includes(file))
    const bytes = await download.arrayBuffer()
    assert.ok(bytes.byteLength > 0)
    console.log(file, bytes.byteLength)
  }
  console.log('Passed', `${Date.now() - job.created}ms`, `${dir}/jobs/${job.id}`)
} finally {
  await stop(worker)
  await stop(api)
}
