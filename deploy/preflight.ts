import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { browserConfig } from '../server/capture.ts'
import { ffmpeg, ffprobe } from '../server/video.ts'
import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import sharp from 'sharp'

if (!existsSync('dist/index.html')) throw new Error('Missing client build.')
const encoders = execFileSync(ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8' })
if (!encoders.includes('libx264') || !encoders.includes(' aac ')) throw new Error('H.264/AAC encoder missing.')
execFileSync(ffprobe, ['-version'])
const image = await sharp(createCanvas(16, 16).toBuffer('image/png')).metadata()
if (image.width !== 16) throw new Error('Unexpected PNG dimensions.')
const fonts = JSON.stringify(GlobalFonts.families)
if (!/Noto Sans (CJK|SC)|Microsoft YaHei|PingFang|Source Han Sans|WenQuanYi/i.test(fonts)) {
  console.warn('No known Chinese font detected. Check a Chinese export before publishing.')
}
console.log('Encoder, FFprobe, Canvas and Sharp are available.')
const { endpoint } = browserConfig()
console.log('Capture mode', endpoint ? 'remote browser screenshots' : 'local browser screenshots')
