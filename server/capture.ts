import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { chromium, type Browser, type Page } from 'playwright-core'
import sharp from 'sharp'
import { addressBook, localProxy, parseUrl } from './network.ts'

export type Asset = { file: string; title: string; detail: string; focus: number; cropped?: boolean; typeset?: boolean }
export type Site = {
  domain: string; name: string; headline: string; description: string; color: string
  action: string; assets: Asset[]
  capture?: { method: 'browser'; url: string; at: number }
}

export class CaptureError extends Error {}

function chromePath() {
  return [
    process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
    '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find(file => file && existsSync(file))
}

export function browserConfig() {
  if (process.env.CAPTURE_MODE === 'html') {
    throw new CaptureError('HTML-only capture is disabled. Configure a browser to capture the real website.')
  }
  const account = process.env.CLOUDFLARE_ACCOUNT_ID
  const custom = process.env.BROWSER_CDP_URL
  if (custom) return { endpoint: custom }
  const token = process.env.CLOUDFLARE_API_TOKEN
  if (account || token) {
    if (!account || !token) throw new CaptureError('Browser Run requires both an account ID and an API token.')
    return { endpoint: `wss://api.cloudflare.com/client/v4/accounts/${account}/browser-run/devtools/browser`, token }
  }
  const executablePath = chromePath() || chromium.executablePath()
  if (!existsSync(executablePath)) throw new CaptureError('Website screenshots require an installed Chromium browser or a configured remote browser.')
  return { executablePath }
}

async function settle(page: Page, top: number) {
  await page.evaluate(scrollTop => window.scrollTo({ top: scrollTop, behavior: 'instant' }), top)
  await page.waitForTimeout(450)
  await page.evaluate(async () => {
    const visibleImages = [...document.images].filter(image => {
      const rect = image.getBoundingClientRect()
      return rect.bottom > 0 && rect.top < innerHeight && rect.width > 80
    })
    await Promise.race([
      Promise.all([document.fonts.ready, ...visibleImages.map(image => image.decode().catch(() => {}))]),
      new Promise(done => setTimeout(done, 1800)),
    ])
  })
}

export async function capture(source: string, dir: string): Promise<Site> {
  const { endpoint, token, executablePath } = browserConfig()
  const url = parseUrl(source)
  const resolve = addressBook()
  await resolve(url)
  const proxy = endpoint ? undefined : await localProxy(resolve)
  let browser: Browser | undefined
  let timer: NodeJS.Timeout | undefined
  try {
    browser = endpoint
      ? await chromium.connectOverCDP(endpoint, { timeout: 18000, headers: token ? { Authorization: `Bearer ${token}` } : {} })
      : await chromium.launch({
          executablePath, chromiumSandbox: true,
          proxy: { server: proxy!.url, bypass: '<-loopback>' },
          args: ['--disable-background-networking', '--disable-dev-shm-usage',
            '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
        })
    timer = setTimeout(() => void browser?.close().catch(() => {}), 90000)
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
        if (++requests > 600 || !['GET', 'HEAD'].includes(req.method()) ||
            ['media', 'eventsource'].includes(req.resourceType())) return await route.abort()
        const target = parseUrl(req.url())
        if (endpoint) await resolve(target)
        await route.continue()
      } catch { await route.abort().catch(() => {}) }
    })
    const response = await page.goto(url.href, { timeout: 28000, waitUntil: 'domcontentloaded' })
    if (!response?.ok()) throw new CaptureError(`The website returned ${response?.status() ?? 'no content'}; no screenshots were generated.`)
    await resolve(parseUrl(page.url()))
    await page.waitForLoadState('load', { timeout: 6000 }).catch(() => {})
    await page.waitForFunction(() => document.body?.innerText.trim().length > 70 ||
      [...document.images].some(image => image.complete && image.naturalWidth > 400), undefined, { timeout: 8000 }).catch(() => {})
    await page.evaluate(async () => {
      await Promise.race([document.fonts.ready, new Promise(done => setTimeout(done, 2000))])
      for (const el of document.querySelectorAll<HTMLElement>('[id*="cookie" i],[class*="cookie-banner" i], [id*="consent" i]')) {
        if (getComputedStyle(el).position === 'fixed' && el.offsetHeight < innerHeight * .65) el.style.display = 'none'
      }
    })
    const preloadHeight = await page.evaluate(() => Math.min(document.documentElement.scrollHeight, 6000))
    for (let top = 600; top < preloadHeight; top += 650) {
      await page.evaluate(scrollTop => window.scrollTo({ top: scrollTop, behavior: 'instant' }), top)
      await page.waitForTimeout(180)
    }
    await settle(page, 0)
    const info = await page.evaluate(() => {
      const text = (node?: Element | null) => (node as HTMLElement | null)?.innerText?.trim().replace(/\s+/g, ' ') || ''
      const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"],meta[property="${name}"]`)?.content.trim() || ''
      const visible = (el: Element) => {
        const rect = el.getBoundingClientRect()
        return rect.width > 28 && rect.height > 10 && rect.left < innerWidth && rect.right > 0 &&
          getComputedStyle(el).visibility !== 'hidden' && !el.closest('footer,aside,nav,[hidden]')
      }
      const heads = [...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(visible)
      const hero = heads.find(el => el.matches('h1')) || heads[0]
      const domain = location.hostname.replace(/^www\./, '')
      const brand = domain.split('.')[0]
      const titles = document.title.split(/\s+[|–—-]\s+|[:|]/).map(s => s.trim())
      const name = titles.find(s => s.toLowerCase().replace(/\s/g, '') === brand) || meta('og:site_name') ||
        (titles[0].length <= 25 ? titles[0] : '') || brand[0].toUpperCase() + brand.slice(1)
      const paragraph = [...document.querySelectorAll('main p,section p,p')].find(el => visible(el) && text(el).length > 35)
      const headline = (text(hero) || meta('og:title') || document.title).slice(0, 160)
      const descriptions = [text(hero?.parentElement?.querySelector('p')), meta('description'), meta('og:description'), text(paragraph)]
      const description = descriptions.find(line => line.length > 38 && !line.includes(headline)) || descriptions.find(Boolean) || ''
      const buttons = [...document.querySelectorAll('a,button')].filter(el => visible(el) && text(el).length < 35)
      const action = text(buttons.find(el => /^(get started|try|start|download|explore|shop|discover|立即|开始|免费|下载|探索)/i.test(text(el))))
      const colors = buttons.map(el => getComputedStyle(el).backgroundColor)
      const color = colors.find(c => {
        const rgb = c.match(/\d+/g)?.map(Number)
        return rgb?.length === 3 && Math.max(...rgb) - Math.min(...rgb) > 60
      }) || meta('theme-color')
      const regions = heads.filter(el => {
        const y = el.getBoundingClientRect().top + scrollY
        return el !== hero && y > 420 && y < 16000 && text(el).length > 3 &&
          !/cookie|newsletter|frequently asked|testimonials|privacy|faq|sign up|subscribe|sponsor|supported by|partners|community|赞助|合作伙伴|隐私|常见问题|订阅/i.test(text(el))
      }).slice(0, 28).map(el => {
        const rect = el.getBoundingClientRect()
        const block = el.closest('article,section') || el.parentElement?.parentElement
        const paragraph = el.parentElement?.querySelector('p')
        const detail = text(paragraph || block?.querySelector('p')).slice(0, 250)
        return { y: Math.round(rect.top + scrollY), title: text(el).slice(0, 110), detail,
          focus: .5, visual: false }
      })
      const visuals = [...document.querySelectorAll('img,video,canvas')]
        .filter(el => {
          const rect = el.getBoundingClientRect()
          return visible(el) && rect.width >= 400 && rect.height >= 220 &&
            rect.top + scrollY > 600 && rect.top + scrollY < 16000
        }).slice(0, 12).map(el => {
          const rect = el.getBoundingClientRect()
          const heading = heads.filter(head => head.getBoundingClientRect().top <= rect.top).at(-1) || hero
          const block = el.closest('section,article') || el.parentElement
          return { y: Math.round(rect.top + scrollY), title: text(heading).slice(0, 110) || headline,
            detail: text(block?.querySelector('p')).slice(0, 250), focus: .5, visual: true }
        })
      return { domain, name: name.slice(0, 40), headline, description: description.slice(0, 500),
        action, color, regions: [...regions, ...visuals], body: text(document.body).slice(0, 500),
        height: document.documentElement.scrollHeight }
    })
    const { body, regions, height, ...site } = info
    if (!body || /just a moment|verify you are human|access denied|captcha|checking your browser|安全验证/i.test(`${site.headline} ${body.slice(0, 90)}`) ||
        (!site.description && !regions.length && body.length < 70)) {
      throw new CaptureError('The website did not expose usable public content. No replacement images were generated.')
    }
    const assets: Asset[] = []
    const hashes: Buffer[] = []
    const positions: typeof regions = [{ y: 0, title: site.headline, detail: site.description, focus: .5, visual: false }]
    for (const region of regions.sort((first, second) =>
      Number(second.visual) * 2 + Number(!!second.detail) - Number(first.visual) * 2 - Number(!!first.detail))) {
      const y = Math.max(0, Math.min(height - 810, region.y - 138))
      if (positions.every(previous => Math.abs(previous.y - y) >= 400)) positions.push({ ...region, y })
      if (positions.length >= 6) break
    }
    positions.sort((a, b) => a.y - b.y)
    for (const { y, visual, ...item } of positions) {
      await settle(page, y)
      const shot = await page.screenshot({ type: 'jpeg', quality: 94, animations: 'disabled', timeout: 12000 })
      const image = sharp(shot)
      const hash = await image.clone().resize(40, 24, { fit: 'fill' }).greyscale().raw().toBuffer()
      if (Math.max(...hash) - Math.min(...hash) < 10 ||
          hashes.some(h => hash.reduce((d, x, i) => d + Math.abs(x - h[i]), 0) / hash.length < 4)) continue
      hashes.push(hash)
      const file = `shot-${assets.length}.jpg`
      await image.jpeg({ quality: 95 }).toFile(join(dir, file))
      assets.push({ file, ...item })
    }
    if (!assets.length) throw new CaptureError('The browser produced only blank screenshots. No replacement images were generated.')
    return { ...site, assets, capture: { method: 'browser', url: page.url(), at: Date.now() } }
  } finally {
    clearTimeout(timer)
    await browser?.close().catch(() => {})
    proxy?.close()
  }
}
