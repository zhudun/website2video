import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { GlobalFonts } from '@napi-rs/canvas'

const root = 'node_modules/@fontsource-variable'
GlobalFonts.registerFromPath(join(root, 'inter/files/inter-latin-wght-normal.woff2'), 'Studio Sans')
const directory = join(root, 'noto-sans-sc/files')
for (const file of readdirSync(directory)) {
  if (file.endsWith('.woff2')) GlobalFonts.registerFromPath(join(directory, file))
}
export const fontFamily = '"Studio Sans", "Noto Sans SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif'
