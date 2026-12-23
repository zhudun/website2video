import assert from 'node:assert/strict'
import test from 'node:test'
import { browserConfig, capture } from '../server/capture.ts'
import { captureManifest } from '../server/sources.ts'
import { render } from '../server/video.ts'

const site = {
  domain: 'example.com', name: 'Example', headline: 'A real website', description: 'Source description.',
  color: '#ffffff', action: '', assets: [{ file: 'shot-0.jpg', title: 'Website', detail: 'Source copy', focus: .5 }],
}
const captureInfo = { method: 'browser' as const, url: 'https://example.com/', at: Date.now() }

test('HTML-only mode fails explicitly instead of drawing replacement images', async () => {
  const previous = process.env.CAPTURE_MODE
  process.env.CAPTURE_MODE = 'html'
  try {
    assert.throws(browserConfig, /HTML-only capture is disabled/)
    await assert.rejects(capture('https://example.com/', '.'), /HTML-only capture is disabled/)
  } finally {
    if (previous === undefined) delete process.env.CAPTURE_MODE
    else process.env.CAPTURE_MODE = previous
  }
})

test('only browser captures are exposed as source screenshots', () => {
  assert.equal(captureManifest(site), null)
  assert.deepEqual(captureManifest({ ...site, capture: captureInfo }), {
    url: captureInfo.url, capturedAt: captureInfo.at, images: [{ file: 'shot-0.jpg', title: 'Website' }],
  })
  assert.equal(captureManifest({
    ...site, capture: captureInfo, assets: [{ ...site.assets[0], typeset: true }],
  }), null)
  assert.equal(captureManifest({
    ...site, capture: captureInfo, assets: [{ ...site.assets[0], file: '../other.jpg' }],
  }), null)
  assert.equal(captureManifest({ ...site, capture: captureInfo, assets: [] }), null)
})

test('rendering cannot silently reuse legacy image cards', async () => {
  await assert.rejects(render('.', site, {
    track: 'chill', caption: 'Source text.', scenes: [], source: 'site',
  }, () => {}), /Real website screenshots are required/)
})
