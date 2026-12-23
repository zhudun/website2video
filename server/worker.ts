import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { advance, db, jobs } from './db.ts'
import { capture, CaptureError, type Site } from './capture.ts'
import { captureManifest } from './sources.ts'
import { storyboard, LanguageError, type Story } from './story.ts'
import { render, verify } from './video.ts'
import { totalFrames, type Job } from '../shared.ts'

if (process.connected) process.once('disconnect', () => process.exit(0))

type RecordJob = Job & { site: string | null; story: string | null }
// One worker owns this queue. On restart, reuse complete checkpoints and overwrite partial exports.
db.exec("UPDATE jobs SET stage='queued' WHERE finished IS NULL")
const active = new Set<string>()
let encoder = Promise.resolve()

async function processJob(job: RecordJob) {
  const { id } = job
  const dir = join(jobs, id)
  let message = 'Could not capture this website. Try a public page without a login or verification step.'
  try {
    await mkdir(dir, { recursive: true })
    advance(id, 'capturing', 6)
    const saved: Site | undefined = job.site ? JSON.parse(job.site) : undefined
    const reusable = captureManifest(saved) !== null
    const site: Site = reusable ? saved! : await capture(job.url, dir)
    db.prepare('UPDATE jobs SET site=?,name=? WHERE id=?').run(JSON.stringify(site), site.name, id)
    advance(id, 'analyzing', 23)
    message = 'Could not prepare a storyboard from this page.'
    const story: Story = reusable && job.story ? JSON.parse(job.story) : await storyboard(site, dir, job)
    db.prepare('UPDATE jobs SET story=?,caption=?,track=? WHERE id=?').run(JSON.stringify(story), story.caption, story.track, id)
    advance(id, 'waiting', 32)
    message = 'The video could not be encoded. Try again.'
    const task = encoder.then(async () => {
      await render(dir, site, story, frame => advance(id, 'rendering', 34 + Math.floor(frame * 61 / totalFrames)))
      advance(id, 'checking', 96)
      message = 'Export checks failed. Try generating again.'
      await verify(dir)
    })
    encoder = task.catch(() => {})
    await task
    advance(id, 'completed', 100)
    console.log('completed', id, story.source, `${Date.now() - job.created}ms`)
    const files = await readdir(dir).catch(() => [])
    await Promise.allSettled(files.filter(file => /^render-.*\.mp4$/.test(file))
      .map(file => rm(join(dir, file), { force: true })))
  } catch (error) {
    if (error instanceof CaptureError || error instanceof LanguageError) message = error.message
    console.error('failed', id, error instanceof Error ? error.name : 'Error', message)
    if (message.startsWith('Export checks') && error instanceof Error) console.error(error.message.slice(-800))
    advance(id, 'failed', 0, message)
    if (!process.env.KEEP_FAILED_OUTPUTS) await rm(dir, { force: true, recursive: true }).catch(() => {})
  } finally {
    active.delete(id)
  }
}

let nextCleanup = 0
while (true) {
  if (Date.now() >= nextCleanup) {
    const expired = db.prepare('SELECT id FROM jobs WHERE finished < ?').all(Date.now() - 7 * 86400000)
    for (const row of expired) {
      await rm(join(jobs, String(row.id)), { recursive: true, force: true })
      db.prepare('DELETE FROM jobs WHERE id=?').run(row.id)
    }
    nextCleanup = Date.now() + 3600000
  }
  while (active.size < 1) {
    const next = db.prepare("UPDATE jobs SET stage='capturing' WHERE id=(SELECT id FROM jobs WHERE stage='queued' ORDER BY created LIMIT 1) RETURNING *").get() as RecordJob | undefined
    if (!next) break
    active.add(next.id)
    void processJob(next)
  }
  await delay(700)
}
