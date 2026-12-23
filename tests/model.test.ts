import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { storyboard, LanguageError } from '../server/story.ts'

const site = {
  domain: 'example.org', name: 'Example', headline: 'Plan projects together', color: '#555555',
  description: 'Organize tasks and project plans with your team.', action: 'Get started',
  assets: [{ file: 'shot-0.jpg', title: 'Plan projects together', detail: 'Organize tasks with your team.', focus: .5 }],
}
const chineseSite = {
  ...site, name: '团队空间', headline: '与团队一起规划项目', description: '整理团队的任务和项目计划。',
  assets: [{ ...site.assets[0], title: '与团队一起规划项目', detail: '整理团队任务。' }],
}

async function setup(t: TestContext, model = 'deepseek-flash') {
  const dir = await mkdtemp(join(tmpdir(), 'studio-model-test-'))
  const saved = { MODEL_API_KEY: process.env.MODEL_API_KEY, MODEL_ENDPOINT: process.env.MODEL_ENDPOINT, MODEL_NAME: process.env.MODEL_NAME }
  t.after(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true })
  })
  process.env.MODEL_API_KEY = 'test-model-key'
  process.env.MODEL_ENDPOINT = 'https://model.invalid/chat/completions'
  process.env.MODEL_NAME = model
  await sharp({ create: { width: 64, height: 36, channels: 3, background: '#56a870' } })
    .jpeg().toFile(join(dir, 'shot-0.jpg'))
  return dir
}

test('DeepSeek translates English source into Chinese with bounded non-thinking requests', async t => {
  const dir = await setup(t)
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    calls++
    assert.equal(input, process.env.MODEL_ENDPOINT)
    const body = JSON.parse(init.body as string)
    assert.equal(body.model, 'deepseek-flash')
    assert.deepEqual(body.thinking, { type: 'disabled' })
    assert.equal(body.max_tokens, 1800)
    assert.deepEqual(body.response_format, { type: 'json_object' })
    assert.equal(body.enable_thinking, undefined)
    assert.match(body.messages[0].content, /Simplified Chinese/)
    assert.match(body.messages[0].content, /evidence verbatim in its source language/)
    assert.match(body.messages[1].content[1].image_url.url, /^data:image\/jpeg;base64,/)
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      track: 'upbeat', caption: '使用 Example 与团队一起规划项目，整理任务和计划。',
      shots: Array(3).fill({ asset: 0, headline: '与团队一起规划项目', evidence: site.headline, layout: 'showcase' }),
    }) } }] })
  })
  const story = await storyboard(site, dir, { language: 'zh', music: 'auto' })
  assert.equal(calls, 1)
  assert.equal(story.source, 'model')
  assert.match(story.caption, /与团队一起规划项目/)
  assert.equal(story.scenes.at(-1)?.headline, '了解更多')
})

test('DeepSeek translates Chinese source into English while retaining original evidence', async t => {
  const dir = await setup(t)
  t.mock.method(globalThis, 'fetch', async (_input: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string)
    assert.match(body.messages[0].content, /every headline in English/)
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      track: 'chill', caption: 'Plan projects with 团队空间. Organize tasks together.',
      shots: Array(3).fill({ asset: 0, headline: 'Plan projects together', evidence: chineseSite.headline, layout: 'split' }),
    }) } }] })
  })
  const story = await storyboard(chineseSite, dir, { language: 'en', music: 'auto' })
  assert.equal(story.source, 'model')
  assert.match(story.caption, /Plan projects/)
  assert.equal(story.scenes.at(-1)?.headline, 'Explore')
})

test('wrong-language model responses are retried once and never silently accepted', async t => {
  const dir = await setup(t)
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      track: 'upbeat', caption: 'Plan projects together with Example.',
      shots: Array(3).fill({ asset: 0, headline: site.headline, evidence: site.headline, layout: 'showcase' }),
    }) } }] })
  })
  await assert.rejects(storyboard(site, dir, { language: 'zh', music: 'auto' }), LanguageError)
  assert.equal(calls, 2)
})

test('Qwen requests retain their existing provider-specific parameters', async t => {
  const dir = await setup(t, 'qwen3.5-plus')
  t.mock.method(globalThis, 'fetch', async (_input: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string)
    assert.equal(body.enable_thinking, false)
    assert.equal(body.thinking, undefined)
    assert.equal(body.max_tokens, undefined)
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      track: 'upbeat', caption: 'Plan projects together with Example.',
      shots: Array(3).fill({ asset: 0, headline: site.headline, evidence: site.headline, layout: 'showcase' }),
    }) } }] })
  })
  assert.equal((await storyboard(site, dir, { language: 'en', music: 'auto' })).source, 'model')
})
