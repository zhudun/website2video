import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import { encode, verify } from '../server/video.ts'
import sharp from 'sharp'

// Original motion study for the empty studio, independent of the website pipeline.
const path = 'public/sample'
await mkdir(path, { recursive: true })
const w = 1920, h = 1080
const cloth = createCanvas(w, h)
const surface = cloth.getContext('2d')
const image = surface.createImageData(w, h)
const ramp = [
  [0, 8, 5, 24], [.16, 24, 16, 70], [.3, 54, 32, 166], [.45, 81, 66, 246],
  [.56, 144, 119, 255], [.68, 209, 142, 243], [.78, 255, 135, 129],
  [.88, 255, 171, 99], [1, 255, 233, 200],
]
const palette = Array.from({ length: 1000 }, (_, i) => {
  const f = i / 1000
  const b = ramp.findIndex(r => r[0] > f)
  const [a, z] = [ramp[b - 1], ramp[b]]
  return a.slice(1).map((c, j) => c + (z[j + 1] - c) * (f - a[0]) / (z[0] - a[0]))
})
let seed = 4242
const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
for (let i = 0; i < w; i++) {
  const x = i / w
  const wave = .64 + .18 * Math.sin(6 * x - .6) - .36 * x
  const fold = .8 + .15 * Math.sin(6.4 * x - 1.5) - .16 * x
  const top = -.26 + .48 * Math.cos(4 * x - .5) + .62 * x
  for (let j = 0; j < h; j++) {
    const y = j / h
    const a = y - wave, b = y - fold, c = y - top
    let v = .16 + .12 * Math.cos(x * 6 + y * 2.5) + .06 * Math.sin(10 * x - 6 * y)
    v += (.56 - .33 * x) * Math.exp(-Math.abs(c) * (c < 0 ? 5 : 24))
    v += (.28 + .48 * x) * Math.exp(-Math.abs(a) * (a < 0 ? 10 : 3.9))
    v += .12 * Math.exp(-Math.abs(a) * 90)
    if (b > 0) v = v * .2 + .1 + .72 * Math.exp(-b * 8) * (.92 - .35 * Math.sin(x * 5))
    v += .18 * Math.exp(-Math.abs(b) * 30)
    const grain = (random() - .5) * 17
    const rgb = palette[Math.min(999, Math.max(0, Math.floor(v * 999)))]
    const k = 4 * (j * w + i)
    for (let n = 0; n < 3; n++) image.data[k + n] = rgb[n] + grain
    image.data[k + 3] = 255
  }
}
surface.putImageData(image, 0, 0)

function draw(ctx: SKRSContext2D, frame: number) {
  const shot = Math.floor(frame / 120)
  const p = frame % 120 / 120
  const ease = 1 - (1 - p) ** 4
  const light = shot === 1 || shot === 4
  const ink = '#141021'
  ctx.fillStyle = light ? '#f4f1ee' : ink
  ctx.fillRect(0, 0, w, h)
  ctx.translate(w / 2, h / 2)
  function label(title: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'center') {
    ctx.font = `bold ${size}px Arial, sans-serif`
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.fillStyle = color
    ctx.fillText(title, x, y)
  }
  function logo(x: number, y: number, scale: number, color: string) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(scale, scale)
    ctx.fillStyle = color
    for (let i = 0; i < 3; i++) {
      ctx.beginPath()
      const x = -410 + i * 62
      const y = i === 0 ? -14 : -88
      ctx.moveTo(x, 77)
      ctx.lineTo(x + (77 - y) * .5, y)
      ctx.lineTo(x + (77 - y) * .5 + 54, y)
      ctx.lineTo(x + 54, 77)
      ctx.fill()
    }
    label('Forma', 156, 4, 188, color)
    ctx.restore()
  }
  if ([0, 2, 5].includes(shot)) {
    ctx.drawImage(cloth, -960 - p * 95, -540 - p * 110, 1920 + p * 280, 1080 + p * 190)
    if (shot !== 2) {
      logo(0, shot === 5 ? -55 : -8, 1 + .045 * ease, 'white')
      if (shot === 5) label('Bring ideas together.', 0, 132, 53, '#fff')
      return
    }
  }
  if (shot === 1 || shot === 4) {
    logo(0, -327, .34, ink)
    label(shot === 1 ? 'A space to think.' : 'Made for teams.', 0, -75 + 35 * (1 - ease), 157, ink)
    for (let i = 0; i < 3; i++) {
      ctx.save()
      ctx.translate((i - 1) * 450, 353 + 110 * (1 - ease))
      ctx.rotate((i - 1) * (.18 - .09 * p))
      ctx.beginPath()
      ctx.roundRect(-230, -175, 460, 430, 25)
      ctx.clip()
      if (i === 1) ctx.drawImage(cloth, -420, -180, 820, 470)
      else {
        ctx.fillStyle = i ? '#b3acfc' : '#ffd6bd'
        ctx.fillRect(-230, -175, 460, 430)
        label(i ? 'Aa' : '01', 0, 13, 148, ink)
      }
      ctx.restore()
    }
    return
  }
  if (shot === 3) {
    ctx.scale(1.32 + .16 * p, 1.32 + .16 * p)
    ctx.translate(-130, 0)
  } else ctx.translate(0, 110 * (1 - ease))
  ctx.fillStyle = '#f4f4f5'
  ctx.beginPath()
  ctx.roundRect(-765, -420, 1530, 840, 32)
  ctx.fill()
  logo(-592, -332, .28, ink)
  for (const [index, t] of ['Projects', 'Shared', 'Favorites', 'Archive'].entries()) {
    label(t, -695, -202 + index * 72, 28, index ? '#706e76' : ink, 'left')
  }
  label('Design board', -370, -323, 46, ink, 'left')
  ctx.drawImage(cloth, -375, -243, 1050, 578)
  label('In motion.', 145, 45, 112, 'white')
  ctx.translate(370 - 328 * ease, 210 - 98 * ease)
  ctx.fillStyle = '#bbfb81'
  ctx.beginPath()
  ctx.moveTo(-70, -58)
  ctx.lineTo(-58, -6)
  ctx.lineTo(-18, -43)
  ctx.fill()
  ctx.fillRect(-25, -15, 124, 62)
  label('Alex', 37, 15, 32, ink)
}
if (process.argv.includes('--preview')) {
  await mkdir('out', { recursive: true })
  await sharp(cloth.toBuffer('image/png')).resize(800).jpeg().toFile('out/cloth.jpg')
} else {
  await encode(path, 'upbeat', 0, draw, () => {})
  await writeFile(`${path}/caption.txt`, 'Forma. Bring ideas together.')
  await verify(path)
  await sharp(`${path}/poster.png`).resize(1440).jpeg({ quality: 93 }).toFile(`${path}/poster.jpg`)
  await rm(`${path}/poster.png`)
  await rm(`${path}/caption.txt`)
}
