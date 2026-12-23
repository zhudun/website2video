import type { Site } from './capture.ts'
import type { CaptureManifest } from '../shared.ts'

export function captureManifest(site?: Site): CaptureManifest | null {
  if (site?.capture?.method !== 'browser' || !site.capture.url ||
      !Number.isFinite(site.capture.at) || !site.assets.length ||
      site.assets.some(asset => asset.typeset || !/^shot-\d+\.jpg$/.test(asset.file))) return null
  return {
    url: site.capture.url,
    capturedAt: site.capture.at,
    images: site.assets.map(({ file, title }) => ({ file, title })),
  }
}
