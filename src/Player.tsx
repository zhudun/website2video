import { useRef, useState, type CSSProperties } from 'react'
import { Maximize, Minimize, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react'
import { duration, type Job } from '../shared.ts'
import { studioPath } from './paths.ts'

function clock(t: number) {
  return '0:' + Math.floor(t).toString().padStart(2, '0')
}

export function Player({ job, onPlay }: { job?: Job; onPlay: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState(false)
  const path = studioPath(job ? `/api/jobs/${job.id}` : '/sample')
  const ended = time >= duration
  const seek = (seconds: number) => {
    if (video.current) video.current.currentTime = seconds
    setTime(seconds)
  }
  const toggle = () => {
    const player = video.current!
    if (player.paused) {
      if (ended) seek(0)
      void player.play().catch(() => setError(true))
    } else player.pause()
  }
  const fullscreen = async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else if (frame.current?.requestFullscreen) {
      await frame.current.requestFullscreen()
      setExpanded(true)
      document.addEventListener('fullscreenchange', () => setExpanded(!!document.fullscreenElement), { once: true })
    } else (video.current as HTMLVideoElement & { webkitEnterFullscreen(): void }).webkitEnterFullscreen()
  }
  const progress = { '--seek': `${time / duration * 100}%` } as CSSProperties
  return <div style={progress}>
    <div className="screen" ref={frame}>
      <video ref={video} playsInline muted={muted} poster={`${path}/poster.${job ? 'png' : 'jpg'}`}
        preload="metadata" src={`${path}/video.mp4`} onClick={toggle} onDoubleClick={fullscreen}
        onPlay={() => { setPlaying(true); onPlay() }} onPause={() => setPlaying(false)}
        onTimeUpdate={e => setTime(Math.min(duration, e.currentTarget.currentTime))}
        onEnded={() => setTime(duration)} onError={() => setError(true)} />
      {!job && <span className="sample">Sample video</span>}
      {error && <div className="media-error">Video unavailable <button onClick={() => { setError(false); video.current?.load() }}>Retry</button></div>}
      <div className="transport flex items-center gap-3">
        <button className="icon" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
          {playing ? <Pause size={18} fill="currentColor" /> : ended ? <RotateCcw size={19} /> : <Play size={18} fill="currentColor" />}
        </button>
        <span className="timing">{clock(time)} <span>/ {clock(duration)}</span></span>
        <input type="range" aria-label="Seek" min="0" max={duration} step=".05" value={time} onChange={e => seek(+e.target.value)} />
        <button className="icon" aria-label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(!muted)}>
          {muted ? <VolumeX size={19} /> : <Volume2 size={19} />}
        </button>
        <button className="icon" aria-label="Fullscreen" onClick={fullscreen}>{expanded ? <Minimize size={18} /> : <Maximize size={18} />}</button>
      </div>
    </div>
    <div className="timeline">
      <div className="ruler flex justify-between">
        {[0, 4, 8, 12, 16, 20, 24].map(t => <span key={t}>{clock(t)}</span>)}
      </div>
      <div className="strip">
        <img src={`${path}/strip.jpg`} alt="" draggable="false" />
        <div className="ticks" />
        <div className="head" />
        <input type="range" aria-label="Timeline" min="0" max={duration} step=".05" value={time} onChange={e => seek(+e.target.value)} />
      </div>
    </div>
  </div>
}
