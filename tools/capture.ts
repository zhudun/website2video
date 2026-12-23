import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { capture } from '../server/capture.ts'
import { parseUrl } from '../server/network.ts'

if (!process.argv[2]) throw new Error('Usage: node tools/capture.ts https://public-website.example/')
const source = parseUrl(process.argv[2])
const directory = resolve('output', 'captures', `${Date.now()}-${source.hostname}`)
await mkdir(directory, { recursive: true })
const site = await capture(source.href, directory)
await writeFile(resolve(directory, 'site.json'), JSON.stringify(site, null, 2))
console.log('Source:', site.capture!.url)
console.log('Screenshots:', site.assets.length)
console.log('Directory:', directory)
for (const asset of site.assets) console.log(asset.file, asset.title)
