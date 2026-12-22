import { get as http } from 'node:http'
import { get as https } from 'node:https'
import { join } from 'node:path'
import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { createCanvas } from '@napi-rs/canvas'
import sharp from 'sharp'
import { addressBook, parseUrl } from './network.ts'
import type { Site } from './capture.ts'
import { fontFamily } from './fonts.ts'

// Pin each connection to a checked address, including image requests and every redirect.
async function load(url: URL, resolve: ReturnType<typeof addressBook>, image = false) {
  const signal = AbortSignal.timeout(image ? 8500 : 18000)
  for (let n = 0; n < 5; n++) {
    const ip = await resolve(url)
    const fetch = url.protocol === 'https:' ? https : http
    const response = await new Promise<import('node:http').IncomingMessage>((done, fail) => {
      fetch(url, {
        agent: false, signal, family: ip.includes(':') ? 6 : 4,
        lookup: (_host, _opts, cb) => cb(null, ip, ip.includes(':') ? 6 : 4),
        headers: { 'User-Agent': 'Website2Video/1.0', 'Accept-Encoding': 'identity',
          Accept: image ? 'image/jpeg,image/png,image/webp' : 'text/html' },
      }, done).on('error', fail)
    })
    const code = response.statusCode || 0
    if ([301, 302, 303, 307, 308].includes(code) && response.headers.location) {
      response.destroy()
      url = parseUrl(new URL(response.headers.location, url).href)
      continue
    }
    const mime = response.headers['content-type']?.split(';')[0].trim() || ''
    if (code !== 200 || (image ? !/^image\/(png|jpeg|webp|avif)$/i.test(mime) : mime !== 'text/html')) {
      response.destroy()
      throw new Error('Page or image unavailable.')
    }
    let size = 0
    const parts = []
    for await (const chunk of response) {
      size += chunk.length
      if (size > (image ? 6000000 : 2500000)) throw new Error('Response too large.')
      parts.push(chunk)
    }
    return { url, bytes: Buffer.concat(parts) }
  }
  throw new Error('Too many redirects.')
}

type Node = DefaultTreeAdapterMap['node']
const ignored = new Set(['script', 'style', 'svg', 'nav', 'footer', 'aside', 'template', 'noscript', 'form'])
export function extract(html: string, domain: string) {
  const document = parse(html)
  const meta = new Map<string, string>()
  const headings: { title: string; detail: string; image?: string }[] = []
  const images: string[] = []
  let title = '', intro = '', action = '', headline = ''
  const text = (node: Node): string => 'value' in node ? node.value :
    'childNodes' in node && !ignored.has(node.nodeName) ? node.childNodes.map(text).join(' ') : ''
  const walk = (node: Node, depth: number) => {
    if (depth > 100 || ignored.has(node.nodeName)) return
    if ('attrs' in node) {
      const tag = node.tagName
      const attrs = Object.fromEntries(node.attrs.map(a => [a.name, a.value]))
      if ('hidden' in attrs || attrs['aria-hidden'] === 'true') return
      if (tag === 'meta' && attrs.content) meta.set(attrs.property || attrs.name, attrs.content.trim())
      if (tag === 'img' && attrs.src && !/logo|icon|avatar|\.svg|^data:/i.test(attrs.src) && images.length < 16) {
        images.push(attrs.src)
        const previous = headings.at(-1)
        if (previous && !previous.image) previous.image = attrs.src
      }
      if (/^(title|h1|h2|h3|p|a|button)$/.test(tag)) {
        const words = text(node).trim().replace(/\s+/g, ' ').slice(0, 400)
        if (tag === 'title') title = words
        if (tag === 'h1' && !headline) headline = words
        if ((tag === 'h2' || tag === 'h3') && words.length >= 3 && words.length <= 100 &&
            !/sponsor|newsletter|partner|community|faq|cookie|privacy|sign in|log in|赞助|隐私|订阅/i.test(words) &&
            headings.length < 24) headings.push({ title: words, detail: '' })
        if (tag === 'p' && words.length >= 15) {
          const previous = headings.at(-1)
          if (previous && !previous.detail) previous.detail = words
          if (!intro) intro = words
        }
        if (!action && (tag === 'a' || tag === 'button') && words.length < 32 &&
            /^(get started|try|explore|download|start|shop|立即|开始|快速上手|下载)/i.test(words)) action = words
      }
    }
    if ('childNodes' in node) for (const child of node.childNodes) walk(child, depth + 1)
  }
  walk(document, 0)
  const description = intro || meta.get('description') || meta.get('og:description') || ''
  headline ||= meta.get('og:title') || title
  if (!headline || (!intro && !headings.some(item => item.detail)) ||
      /captcha|verify you are human|access denied|just a moment|checking your browser|^(login|log in|sign in)\b|安全验证|^登录/i.test(`${headline} ${title}`)) {
    throw new Error('Public HTML contains too little usable content.')
  }
  const shortName = title.split(/\s+[|–—-]\s+|[:|]/)[0]
  const name = (meta.get('og:site_name') || (shortName && shortName.length <= 26 ? shortName : domain.split('.')[0])).slice(0, 40)
  const color = meta.get('theme-color') || ''
  const hero = { title: headline.slice(0, 140), detail: description, image: meta.get('og:image') || meta.get('twitter:image') || images[0] }
  const features = headings.filter(item => item.detail || item.image).slice(0, 4)
  return { domain, name, color, action, description, headline, regions: [hero, ...features] }
}

// Re-typeset a site's real copy when it provides no suitable visual for a section.
function copyArt(site: Site, words: string, index: number) {
  const ctx = createCanvas(1440, 810).getContext('2d')
  ctx.fillStyle = '#fafafa'
  ctx.fillRect(0, 0, 1440, 810)
  ctx.fillStyle = '#345e53'
  if (/^#[a-f\d]{6}$/i.test(site.color)) ctx.fillStyle = site.color
  ctx.fillRect(0, 0, 42, 810)
  ctx.fillRect(105, 168, 75 + index * 45, 9)
  ctx.fillStyle = '#151719'
  ctx.font = `bold 42px ${fontFamily}`
  ctx.fillText(site.name, 105, 118, 1150)
  ctx.font = `bold 62px ${fontFamily}`
  const lines = ['']
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(words)) {
    const last = lines.length - 1
    if (ctx.measureText(lines[last] + segment).width > 1210 && lines[last]) lines.push(segment.trimStart())
    else lines[last] += segment
  }
  lines.slice(0, 5).forEach((line, i) => ctx.fillText(line + (i === 4 && lines.length > 5 ? '…' : ''), 105, 300 + 80 * i, 1210))
  ctx.font = `34px ${fontFamily}`
  ctx.fillText(site.domain, 105, 738, 1100)
  return ctx.canvas.toBuffer('image/png')
}

export async function captureHtml(url: URL, dir: string): Promise<Site> {
  const resolve = addressBook()
  const response = await load(url, resolve)
  const { regions, ...info } = extract(response.bytes.toString('utf8'), response.url.hostname.replace(/^www\./, ''))
  const site: Site = { ...info, assets: [] }
  const seen = new Set<string>()
  for (const [index, region] of regions.entries()) {
    let image: Buffer | undefined
    if (region.image && !seen.has(region.image)) {
      seen.add(region.image)
      try {
        const source = parseUrl(new URL(region.image, response.url).href)
        const asset = await load(source, resolve, true)
        const photo = sharp(asset.bytes, { limitInputPixels: 18000000 })
        const meta = await photo.metadata()
        if (['jpeg', 'webp', 'png', 'heif'].includes(meta.format!) && meta.width! >= 420 && meta.height! >= 220) {
          image = await photo.resize(1440, 810, { fit: 'contain', background: '#fcfcfc' }).png().toBuffer()
        }
      } catch { /* The section's text can still carry this scene. */ }
    }
    const { title, detail } = region
    if (!detail && !image) continue
    const file = `shot-${site.assets.length}.jpg`
    await sharp(image || copyArt(site, detail, index)).jpeg({ quality: 94 }).toFile(join(dir, file))
    site.assets.push({ file, title, detail, focus: .5, typeset: !image })
  }
  if (!site.assets.length) throw new Error('No source content to render.')
  return site
}
