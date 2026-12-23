import { parse, type DefaultTreeAdapterMap } from 'parse5'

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
