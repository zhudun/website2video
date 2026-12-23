export const tracks = {
  chill: { bpm: 96, label: 'Chill' },
  upbeat: { bpm: 120, label: 'Upbeat' },
  driving: { bpm: 128, label: 'Driving' },
} as const

export type Track = keyof typeof tracks
export type Options = { music: Track | 'auto'; language: 'auto' | 'en' | 'zh' }
export type CaptureManifest = {
  url: string
  capturedAt: number
  images: { file: string; title: string }[]
}
export const stages = ['queued', 'capturing', 'analyzing', 'waiting', 'rendering', 'checking', 'completed', 'failed'] as const
export type Stage = typeof stages[number]
export type Job = Options & {
  id: string
  url: string
  stage: Stage
  progress: number
  created: number
  finished: number | null
  name: string
  caption: string
  track: Track | null
  error: string
}
export const duration = 24
export const fps = 30
export const totalFrames = duration * fps
