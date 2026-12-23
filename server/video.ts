import { createRequire } from 'node:module'
import { spawn, execFile } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { readFile, writeFile, rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas'
import sharp from 'sharp'
import { duration, fps, totalFrames, tracks, type Track } from '../shared.ts'
import type { Site } from './capture.ts'
import type { Scene, Story } from './story.ts'
import { fontFamily } from './fonts.ts'
import { captureManifest } from './sources.ts'

const run = promisify(execFile)
const require = createRequire(import.meta.url)
function binary(name: 'ffmpeg' | 'ffprobe') {
  if (process.env[`${name.toUpperCase()}_PATH`]) return process.env[`${name.toUpperCase()}_PATH`]!
  try { return require(`@${name}-installer/${name}`).path as string }
  catch { return name }
}
export const ffmpeg = binary('ffmpeg')
export const ffprobe = binary('ffprobe')
const width = 1920
const height = 1080
const ease = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3)

export async function encode(dir: string, track: Track, posterFrame: number,
  draw: (ctx: SKRSContext2D, frame: number) => void, progress: (frame: number) => void) {
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  const temporary = join(dir, `render-${randomUUID()}.mp4`)
  const audio = join('assets', 'music', `${track}-${tracks[track].bpm}bpm.wav`)
  const child = spawn(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba',
    '-s', `${width}x${height}`, '-r', String(fps), '-i', 'pipe:0', '-i', audio,
    '-filter_threads', '1', '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast',
    '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k',
    '-af', 'apad,afade=t=in:st=0:d=0.24,afade=t=out:st=22.6:d=1.4', '-t', String(duration),
    '-movflags', '+faststart', temporary,
  ], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'], timeout: 360000 })
  let error = ''
  child.stderr.on('data', b => { error = (error + b).slice(-1000) })
  child.stdin.on('error', () => {})
  const closed = once(child, 'close').catch(() => [1])
  try {
    for (let frame = 0; frame < totalFrames; frame++) {
      ctx.save()
      draw(ctx, frame)
      ctx.restore()
      if (frame === posterFrame) await writeFile(join(dir, 'poster.png'), await canvas.encode('png'))
      // The encoder can lag behind Skia. Reuse the surface only after the pipe accepts the frame.
      await new Promise<void>((resolve, reject) => {
        child.stdin.write(canvas.data(), err => err ? reject(err) : resolve())
      })
      if (frame % 15 === 0) progress(frame)
    }
    child.stdin.end()
    const [status] = await closed
    if (status !== 0) throw new Error(error || 'Encoder failed.')
    await rename(temporary, join(dir, 'video.mp4'))
  } finally {
    if (child.exitCode === null) child.kill()
    await closed
    await rm(temporary, { force: true })
  }
}

function text(ctx: SKRSContext2D, line: string, x: number, y: number, size: number, limit: number, color: string, center = false) {
  ctx.fillStyle = color
  ctx.font = `bold ${size}px ${fontFamily}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = center ? 'center' : 'left'
  ctx.fillText(line, x, y, limit)
}

function lines(ctx: SKRSContext2D, title: string, size: number, limit: number) {
  ctx.font = `bold ${size}px ${fontFamily}`
  const words = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(title)
  const result = ['']
  for (const { segment } of words) {
    const index = result.length - 1
    const next = result[index] + segment
    if (result[index] && ctx.measureText(next).width > limit) result.push(segment.trimStart())
    else result[index] = next
  }
  return result.map(line => line.trim()).filter(Boolean)
}

function palette(value: string) {
  const sample = createCanvas(1, 1).getContext('2d')
  sample.fillStyle = '#55e9ac'
  if (/^(#[a-f\d]{3,8}|rgb\([\d., ]+\))$/i.test(value)) sample.fillStyle = value
  sample.fillRect(0, 0, 1, 1)
  const rgb = [...sample.getImageData(0, 0, 1, 1).data].slice(0, 3)
  if (Math.max(...rgb) < 50) rgb.fill(198)
  const mix = (scale: number, bias: number) => `rgb(${rgb.map(v => Math.round(v * scale + bias)).join(',')})`
  return { ink: mix(.085, 9), accent: mix(.67, 81), soft: mix(.18, 204) }
}

export async function render(dir: string, site: Site, story: Story, progress: (frame: number) => void) {
  if (!captureManifest(site)) throw new Error('Real website screenshots are required before rendering.')
  const images = await Promise.all(site.assets.map(asset => loadImage(join(dir, asset.file))))
  const { ink, accent, soft } = palette(site.color)
  const cache = new Map<Scene, string[]>()
  const opening = story.scenes[0]
  await writeFile(join(dir, 'caption.txt'), story.caption, 'utf8')
  await encode(dir, story.track, Math.floor(opening.end * .7), (ctx, frame) => {
    const scene = story.scenes.find(s => frame < s.end)!
    const index = story.scenes.indexOf(scene)
    const { layout, headline, asset, start, end } = scene
    const p = (frame - start) / (end - start)
    const intro = ease((frame - start + 3) / 22)
    const cropped = site.assets[asset].cropped
    const split = layout === 'split' || cropped
    const detail = layout === 'detail'
    const closing = layout === 'outro'
    const bg = split ? soft : ink
    const fg = split ? ink : '#fff'
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, width, height)
    const screen = (x: number, y: number, w: number, h: number, zoom: number, radius: number) => {
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, radius)
      ctx.clip()
      const image = images[asset]
      const fit = site.assets[asset].typeset
      const scale = fit ? Math.min(w / image.width, h / image.height) * (.94 + p * .06)
        : Math.max(w / image.width, h / image.height) * zoom
      const iw = image.width * scale
      const ih = image.height * scale
      ctx.drawImage(image, x - (iw - w) * site.assets[asset].focus, y - (ih - h) * (.25 + p * .3), iw, ih)
      ctx.restore()
    }
    if (closing) {
      ctx.translate(960, 540)
      ctx.scale(.92 + intro * .08 + p * .03, .92 + intro * .08 + p * .03)
      text(ctx, site.name, 0, -90, 154, 1550, fg, true)
      text(ctx, [headline, site.domain].filter(Boolean).join('   /   '), 0, 90, 52, 1480, accent, true)
    } else {
      text(ctx, site.name, 98, 73, 37, 800, split ? ink : accent)
      text(ctx, site.domain, 1610, 73, 30, 410, fg, true)
      if (cropped) {
        const image = images[asset]
        const scale = Math.min(923 / image.width, 640 / image.height) * (.93 + p * .07)
        const w = image.width * scale
        const h = image.height * scale
        screen(1310 - w / 2 + (1 - intro) * 220, 540 - h / 2, w, h, 1, 20)
        text(ctx, String(index).padStart(2, '0'), 100, 244, 42, 200, ink)
      } else if (split) {
        screen(830 + 120 * (1 - intro), 157, 1140, 786, 1 + .09 * p, 24)
        ctx.fillStyle = ink
        ctx.fillRect(100, 243, 120 * intro, 9)
      } else if (detail) {
        screen(95, 136 + (1 - intro) * 80, 1730, 690, 1.02 + .17 * p, 25)
      } else {
        const w = 1240 + p * 64
        screen((width - w) / 2, 296 + (1 - intro) * 150, w, w * 9 / 16, 1, 22)
      }
      const size = split ? (headline.length > 40 ? 65 : 87) : (headline.length > 35 ? 60 : 76)
      const limit = split ? 660 : 1690
      if (!cache.has(scene)) cache.set(scene, lines(ctx, headline, size, limit))
      const rows = cache.get(scene)!
      const lineHeight = Math.min(size * 1.12, (split ? 548 : 154) / rows.length)
      const y = (split ? 570 : detail ? 936 : 211) + (1 - intro) * 54
      rows.forEach((line, i) => text(ctx, line, split ? 100 : 960, y + (i - (rows.length - 1) / 2) * lineHeight,
        Math.min(size, lineHeight * .94), limit, fg, !split))
    }
    // A fast brand-color wipe straddles the cut, without buffering a second scene.
    const remaining = end - frame
    const entering = index > 0 && frame - start < 9
    if (entering || (!closing && remaining < 9)) {
      const offset = entering ? ease((frame - start) / 9) : -(1 - ease(1 - remaining / 9))
      ctx.fillStyle = accent
      ctx.fillRect(width * offset, 0, width, height)
    }
  }, progress)
}

// Preserve titles against dark brand colors. Only near-zero luma counts as black.
export const blackCheck = 'fps=2,scale=320:-2,blackdetect=d=2:pix_th=0.025:pic_th=0.995'

export async function verify(dir: string) {
  const file = join(dir, 'video.mp4')
  const { stdout } = await run(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { windowsHide: true })
  const { streams, format } = JSON.parse(stdout)
  const video = streams.find((s: {codec_type: string}) => s.codec_type === 'video')
  const audio = streams.find((s: {codec_type: string}) => s.codec_type === 'audio')
  const poster = await sharp(join(dir, 'poster.png')).metadata()
  const caption = await readFile(join(dir, 'caption.txt'), 'utf8')
  if (video?.codec_name !== 'h264' || video.width !== width || video.height !== height) throw new Error('Video format mismatch.')
  if (Number(video.nb_frames) !== totalFrames || !(Math.abs(Number(format.duration) - duration) <= .12)) {
    throw new Error(`Unexpected frame count or duration (${video.nb_frames}, ${format.duration}).`)
  }
  if (audio?.codec_name !== 'aac') throw new Error('Missing AAC audio.')
  if (poster.format !== 'png' || poster.width !== width || poster.height !== height) throw new Error('Invalid poster.')
  if (!caption.trim()) throw new Error('Empty caption.')
  const { stderr } = await run(ffmpeg, ['-nostdin', '-threads', '2', '-i', file, '-vf', blackCheck,
    '-af', 'volumedetect', '-f', 'null', '-'], { windowsHide: true })
  const peak = stderr.match(/max_volume:\s*(-?[\d.]+)/)
  if (stderr.includes('black_start:')) throw new Error(`Black video segment ${stderr.match(/black_start:.*$/m)?.[0]}`)
  if (!peak || Number(peak[1]) < -60) throw new Error('Missing music.')
  await run(ffmpeg, ['-nostdin', '-loglevel', 'error', '-y', '-i', file, '-vf',
    'fps=1/2,scale=224:126,tile=12x1', '-frames:v', '1', '-q:v', '3', join(dir, 'strip.jpg')], { windowsHide: true })
}
