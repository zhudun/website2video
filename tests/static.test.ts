import assert from 'node:assert/strict'
import test from 'node:test'
import { extract } from '../server/static.ts'

test('static page preserves multi-language product text and excludes hidden content', () => {
  const site = extract(`<title>Studio | Demo</title><meta property="og:image" content="/hero.jpg">
    <nav><p>Unrelated navigation</p></nav><main><h1>Create &amp; publish</h1>
    <p>Publish one page at a time.</p><h2>合作编辑</h2><p>团队成员可在同一文档内同步编辑和查看更新。</p>
    <script>ignored()</script><footer><h2>Links</h2><p>Unrelated footer content</p></footer></main>`, 'demo.test')
  assert.equal(site.name, 'Studio')
  assert.equal(site.description, 'Publish one page at a time.')
  assert.equal(site.regions[0].image, '/hero.jpg')
  assert.deepEqual(site.regions.map(r => r.title), ['Create & publish', '合作编辑'])
  assert.throws(() => extract('<title>Welcome</title><div id="app"></div>', 'empty.test'))
})
