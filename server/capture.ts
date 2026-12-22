import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { chromium, type Browser } from 'playwright-core'
import sharp from 'sharp'
import { addressBook, localProxy, parseUrl } from './network.ts'

export type Asset = { file: string; title: string; detail: string; focus: number }
export type Site = {
  domain: string; name: string; headline: string; description: string; color: string
  action: string; assets: Asset[]
}

function chromePath() {
  return [
    process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find(file => file && existsSync(file))
}

export async function capture(source: string, dir: string): Promise<Site> {
  const url = parseUrl(source)
  const resolve = addressBook()
  await resolve(url)
  const endpoint = process.env.BROWSER_CDP_URL
  const token = process.env.CLOUDFLARE_API_TOKEN
  if (!endpoint && process.env.NODE_ENV === 'production') throw new Error('Remote browser not configured.')
  const proxy = endpoint ? undefined : await localProxy(resolve)
  let browser: Browser | undefined
  let timer: NodeJS.Timeout | undefined
  try {
    browser = endpoint
      ? await chromium.connectOverCDP(endpoint, { timeout: 18000, headers: token ? { Authorization: `Bearer ${token}` } : {} })
      : await chromium.launch({
          executablePath: chromePath(), chromiumSandbox: true,
          proxy: { server: proxy!.url, bypass: '<-loopback>' },
          args: ['--disable-background-networking', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
        })
    timer = setTimeout(() => void browser?.close().catch(() => {}), 55000)
    const context = await browser.newContext({
      viewport: { width: 1440, height: 810 }, reducedMotion: 'reduce', serviceWorkers: 'block',
      acceptDownloads: false,
    })
    await context.routeWebSocket('**/*', socket => socket.close())
    const page = await context.newPage()
    context.on('page', popup => { if (popup !== page) void popup.close().catch(() => {}) })
    let requests = 0
    await context.route('**/*', async route => {
      try {
        const req = route.request()
        if (++requests > 350 || !['GET', 'HEAD'].includes(req.method()) ||
            ['media', 'eventsource'].includes(req.resourceType())) return await route.abort()
        const target = parseUrl(req.url())
        if (endpoint) await resolve(target)
        await route.continue()
      } catch { await route.abort().catch(() => {}) }
    })
    const response = await page.goto(url.href, { timeout: 28000, waitUntil: 'domcontentloaded' })
    if (!response?.ok()) throw new Error(`The site returned ${response?.status() ?? 'no content'}.`)
    await resolve(parseUrl(page.url()))
    await page.waitForLoadState('load', { timeout: 6000 }).catch(() => {})
    await page.waitForTimeout(1000)
    await page.evaluate(async () => {
      await Promise.race([document.fonts.ready, new Promise(done => setTimeout(done, 2000))])
      for (const el of document.querySelectorAll<HTMLElement>('[id*="cookie" i],[class*="cookie-banner" i], [id*="consent" i]')) {
        if (getComputedStyle(el).position === 'fixed' && el.offsetHeight < innerHeight * .65) el.style.display = 'none'
      }
    })
    const info = await page.evaluate(() => {
      const text = (node?: Element | null) => (node as HTMLElement | null)?.innerText?.trim().replace(/\s+/g, ' ') || ''
      const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"],meta[property="${name}"]`)?.content.trim() || ''
      const visible = (el: Element) => {
        const rect = el.getBoundingClientRect()
        return rect.width > 28 && rect.height > 10 && rect.left < innerWidth && rect.right > 0 && !el.closest('footer,aside,nav,[hidden]')
      }
      const heads = [...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(visible)
      const hero = heads.find(el => el.matches('h1')) || heads[0]
      const domain = location.hostname.replace(/^www\./, '')
      const brand = domain.split('.')[0]
      const titles = document.title.split(/\s+[|–—-]\s+|[:|]/).map(s => s.trim())
      const name = titles.find(s => s.toLowerCase().replace(/\s/g, '') === brand) || meta('og:site_name') ||
        (titles[0].length <= 25 ? titles[0] : '') || brand[0].toUpperCase() + brand.slice(1)
      const paragraph = [...document.querySelectorAll('main p,section p,p')].find(el => visible(el) && text(el).length > 35)
      const description = meta('description') || meta('og:description') || text(paragraph)
      const headline = (text(hero) || meta('og:title') || document.title).slice(0, 160)
      const buttons = [...document.querySelectorAll('a,button')].filter(el => visible(el) && text(el).length < 35)
      const action = text(buttons.find(el => /^(get started|try|start|download|explore|shop|discover|立即|开始|免费|下载|探索)/i.test(text(el))))
      const colors = buttons.map(el => getComputedStyle(el).backgroundColor)
      const color = colors.find(c => {
        const rgb = c.match(/\d+/g)?.map(Number)
        return rgb?.length === 3 && Math.max(...rgb) - Math.min(...rgb) > 60
      }) || meta('theme-color')
      const regions = heads.filter(el => {
        const y = el.getBoundingClientRect().top + scrollY
        return el !== hero && y > 570 && y < 16000 && text(el).length > 3 &&
          !/cookie|newsletter|frequently asked|testimonials|privacy|faq|sign up|subscribe/i.test(text(el))
      }).slice(0, 28).map(el => {
        const rect = el.getBoundingClientRect()
        const block = el.closest('article,section') || el.parentElement?.parentElement
        const detail = text(el.parentElement?.querySelector('p') || block?.querySelector('p')).slice(0, 250)
        return { y: Math.round(rect.top + scrollY), title: text(el).slice(0, 110), detail,
          focus: Math.min(.78, Math.max(.22, (rect.left + rect.width / 2) / innerWidth)) }
      })
      return { domain, name: name.slice(0, 40), headline, description: description.slice(0, 500),
        action, color, regions, body: text(document.body).slice(0, 500), height: document.body.scrollHeight }
    })
    const { body, regions, height, ...site } = info
    if (!body || /just a moment|verify you are human|access denied|captcha|checking your browser|安全验证/i.test(`${site.headline} ${body.slice(0, 90)}`) ||
        (!site.description && !regions.length && body.length < 70)) throw new Error('No usable public content.')
    const assets: Asset[] = []
    const hashes: Buffer[] = []
    const positions = [{ y: 0, title: site.headline, detail: site.description, focus: .5 }]
    for (const region of regions) {
      const y = Math.max(0, Math.min(height - 810, region.y - 138))
      if (positions.every(previous => Math.abs(previous.y - y) > 425)) positions.push({ ...region, y })
      if (positions.length >= 5) break
    }
    if (positions.length === 1 && height > 1350) {
      positions.push({ y: 590, title: site.description || site.headline, detail: '', focus: .5 })
    }
    const cdp = await context.newCDPSession(page)
    for (const { y, ...item } of positions) {
      await page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), y)
      await page.waitForTimeout(y ? 650 : 200)
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 94 })
      const shot = Buffer.from(data, 'base64')
      const image = sharp(shot)
      const hash = await image.clone().resize(20, 12).greyscale().raw().toBuffer()
      if (Math.max(...hash) - Math.min(...hash) < 10 ||
          hashes.some(h => hash.reduce((d, x, i) => d + Math.abs(x - h[i]), 0) / hash.length < 4)) continue
      hashes.push(hash)
      const file = `shot-${assets.length}.jpg`
      await image.resize(1440, 810).jpeg({ quality: 95 }).toFile(join(dir, file))
      assets.push({ file, ...item })
    }
    if (!assets.length) throw new Error('The website did not produce a visible image.')
    return { ...site, assets }
  } finally {
    clearTimeout(timer)
    await browser?.close().catch(() => {})
    proxy?.close()
  }
}
