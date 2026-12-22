import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseUrl, publicAddress } from '../server/network.ts'
import { storyboard, validateScript } from '../server/story.ts'
import { totalFrames } from '../shared.ts'

const site = {
  domain: 'forma.test', name: 'Forma', headline: 'Design in sync', color: '#555555',
  description: 'Forma brings design teams together.', action: 'Try it',
  assets: [
    { file: 'a.jpg', title: 'Design in sync', detail: '', focus: .5 },
    { file: 'b.jpg', title: 'Board', detail: 'Build a board with your team.', focus: .25 },
  ],
}
test('website input accepts public standard HTTP(S) addresses', () => {
  assert.equal(parseUrl(' example.org ').href, 'https://example.org/')
  assert.equal(parseUrl('http://example.org/product/').pathname, '/product/')
  for (const value of ['localhost', 'https://user@example.org', 'file:///abc', 'https://[::1]', 'https://127.0.0.1', 'https://example.org:8000']) {
    assert.throws(() => parseUrl(value))
  }
  for (const address of ['::1', '::ffff:192.168.0.1', '10.1.3.7', '169.254.169.254', '100.100.100.200']) {
    assert.equal(publicAddress(address), false)
  }
})
test('storyboard references require an existing asset and evidence', () => {
  const shot = { asset: 1, headline: 'Board', layout: 'split', evidence: 'Build a board' }
  const script = { track: 'chill', caption: 'Join a shared board.', shots: Array(3).fill(shot) }
  assert.deepEqual(validateScript(script, site), script)
  assert.throws(() => validateScript({ ...script, shots: Array(3).fill({ ...shot, asset: 4 }) }, site))
  assert.throws(() => validateScript({ ...script, shots: Array(3).fill({ ...shot, evidence: 'Unsupported' }) }, site))
})
test('no-key fallback covers every frame for each music choice', async () => {
  delete process.env.MODEL_API_KEY
  delete process.env.DASHSCOPE_API_KEY
  for (const music of ['auto', 'chill', 'upbeat', 'driving'] as const) {
    const story = await storyboard(site, '.', { language: 'auto', music })
    assert.equal(story.source, 'site')
    assert.equal(story.track, music === 'auto' ? 'chill' : music)
    assert.equal(story.caption.match(/Forma/g)?.length, 1)
    let cursor = 0
    for (const scene of story.scenes) {
      assert.ok(site.assets[scene.asset])
      assert.equal(scene.start, cursor)
      assert.ok(scene.end > cursor)
      cursor = scene.end
    }
    assert.equal(cursor, totalFrames)
  }
})
test('SQLite keeps session ownership and job state', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-test-'))
  process.env.DATA_DIR = dir
  const { db, getJob, history, enqueue, advance } = await import('../server/db.ts')
  try {
    const job = enqueue('one', 'https://example.org', { music: 'auto', language: 'auto' })
    assert.equal(job.stage, 'queued')
    assert.equal(getJob(job.id, 'two'), undefined)
    assert.equal(history('two').length, 0)
    advance(job.id, 'rendering', 50)
    assert.equal(getJob(job.id, 'one')?.progress, 50)
    advance(job.id, 'completed', 100)
    assert.ok(history('one')[0].finished)
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
