import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { motion } from 'motion/react'
import {
  ArrowLeft, ArrowUpRight, Check, ChevronDown, CircleAlert, Clapperboard, Clipboard, Copy,
  Download, FileText, Film, Globe2, History, Image, Link2, LoaderCircle, MonitorPlay,
  Moon, Pause, Play, Plus, RefreshCw, Sparkles, Sun, WandSparkles, X,
} from 'lucide-react'
import { tracks, type CaptureManifest, type Job, type Options, type Stage, type Track } from '../shared.ts'
import { Player } from './Player.tsx'
import { currentPage, studioPath } from './paths.ts'
import '@fontsource-variable/inter'
import './style.css'

const status: Record<Stage, string> = {
  queued: 'In queue', capturing: 'Capturing website', analyzing: 'Planning scenes', waiting: 'Waiting to render',
  rendering: 'Rendering video', checking: 'Checking exports', completed: 'Ready', failed: 'Generation failed',
}
const initial: Options = { language: 'auto', music: 'auto' }
const trackIds = Object.keys(tracks) as Track[]
const isBusy = (job: Job) => job.finished === null
const host = (job: Job) => new URL(job.url).hostname
const humanTime = (ms: number) => new Date(ms).toLocaleString('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function Wave({ index }: { index: number }) {
  return <span className="wave" aria-hidden>
    {Array.from({ length: 37 }, (_, i) => <i key={i}
      style={{ height: `${16 + Math.abs(Math.sin(i * 37.3 + index) * Math.cos(i * (.22 + index * .12))) * 84}%` }} />)}
  </span>
}

function Exports({ job }: { job: Job }) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(job.caption)
      setCopied(true)
      setTimeout(() => setCopied(false), 1700)
    } catch { setError(true) }
  }
  return <section className="exports">
    <div className="flex justify-between items-center gap-2">
      <h2>Social caption</h2>
      <button className="icon" aria-label="Copy caption" title="Copy caption" onClick={copy}>
        {copied ? <Check size={18} /> : <Copy size={17} />}
      </button>
    </div>
    <p>{job.caption}</p>
    {error && <p role="alert">Clipboard unavailable. Select the caption to copy.</p>}
    <div className="flex flex-wrap gap-2">
      {([['video.mp4', Film], ['poster.png', Image], ['caption.txt', FileText]] as const).map(([file, Icon]) =>
        <a key={file} className="file" href={studioPath(`/api/jobs/${job.id}/${file}?download`)} download={file}>
          <Icon size={16} />{file}<Download size={15} />
        </a>)}
    </div>
  </section>
}

function App() {
  const [page, setPage] = useState(currentPage)
  const [light, setLight] = useState(localStorage.getItem('theme') === 'light')
  const [list, setList] = useState<Job[]>([])
  const [job, setJob] = useState<Job>()
  const [captureState, setCaptureState] = useState<{ id: string; manifest: CaptureManifest | null }>()
  const [url, setUrl] = useState('')
  const [options, setOptions] = useState(initial)
  const [audio, setAudio] = useState<Track>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [online, setOnline] = useState<boolean>()
  const player = useRef<HTMLAudioElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const historyPage = page === '/history'
  const id = page.match(/^\/jobs\/([a-f0-9-]+)$/)?.[1]
  const current = job?.id === id ? job : undefined
  const captures = captureState?.id === id ? captureState?.manifest : undefined
  const busy = current && isBusy(current)
  const ready = current?.stage === 'completed'
  const same = current && url === current.url && options.language === current.language && options.music === current.music
  const running = list.filter(isBusy).length
  const stopMusic = () => { player.current?.pause(); setAudio(undefined) }
  function navigate(next: string) {
    stopMusic()
    setError('')
    history.pushState({}, '', studioPath(next))
    setPage(next)
    window.scrollTo({ top: 0 })
  }
  function reset() {
    setUrl('')
    setOptions(initial)
    setJob(undefined)
    navigate('/')
    input.current?.focus()
  }
  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
    localStorage.setItem('theme', light ? 'light' : 'dark')
  }, [light])
  useEffect(() => {
    const pop = () => { stopMusic(); setError(''); setPage(currentPage()) }
    addEventListener('popstate', pop)
    return () => removeEventListener('popstate', pop)
  }, [])
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    void fetch(studioPath(`/api/jobs/${id}/captures`), { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(result => { if (!controller.signal.aborted) setCaptureState({ id, manifest: result }) })
      .catch(() => { if (!controller.signal.aborted) setCaptureState({ id, manifest: null }) })
    return () => controller.abort()
  }, [id, current?.stage])
  useEffect(() => {
    let stopped = false
    let timer: number
    let initialJob = true
    async function refresh() {
      let delay = 15000
      try {
        const response = await fetch(studioPath('/api/jobs'))
        if (!response.ok) throw new Error()
        const data: { jobs: Job[] } = await response.json()
        if (stopped) return
        setOnline(true)
        setList(data.jobs)
        if (data.jobs.some(isBusy)) delay = 2000
        if (id) {
          const detail = await fetch(studioPath(`/api/jobs/${id}`))
          if (stopped) return
          if (detail.status === 404) {
            setError('Video not found in this session.')
            setJob(undefined)
            return
          }
          if (!detail.ok) throw new Error()
          const next: Job = await detail.json()
          if (stopped) return
          setJob(next)
          if (initialJob) {
            setOptions({ language: next.language, music: next.music })
            setUrl(next.url)
            initialJob = false
          }
        }
      } catch { if (!stopped) { setOnline(false); delay = 3500 } }
      if (!stopped) timer = window.setTimeout(refresh, delay)
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer) }
  }, [id, page])

  async function generate(e: FormEvent) {
    e.preventDefault()
    if (!url.trim()) { setError('Enter a website URL to continue.'); input.current?.focus(); return }
    setLoading(true)
    setError('')
    stopMusic()
    try {
      const response = await fetch(studioPath('/api/jobs'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, ...options }),
      })
      const result = await response.json()
      if (!response.ok) return setError(result.error || 'Unable to create a video.')
      setJob(result)
      navigate(`/jobs/${result.id}`)
      if (matchMedia('(max-width: 800px)').matches) requestAnimationFrame(() => document.querySelector('.preview')?.scrollIntoView({ behavior: 'smooth' }))
    } catch { setError('Unable to reach the studio. Try again shortly.') }
    finally { setLoading(false) }
  }

  async function listen(track: Track) {
    if (track === audio) return stopMusic()
    document.querySelector('video')?.pause()
    const el = player.current!
    el.src = studioPath(`/api/music/${track}`)
    try { await el.play(); setAudio(track) }
    catch { setError('Audio preview unavailable.') }
  }
  async function paste() {
    try { setUrl(await navigator.clipboard.readText()); setError('') }
    catch { setError('Clipboard access blocked. Paste the URL into the field.') }
    input.current?.focus()
  }
  return <>
    <header>
      <div className="wrap flex items-center h-full">
        <button className="brand flex items-center" onClick={reset}><img src={studioPath('/mark.svg')} alt="" />Website2Video</button>
        <nav className="flex items-stretch h-full">
          <button className={!historyPage ? 'active' : ''} onClick={() => navigate(job ? `/jobs/${job.id}` : '/')}><Clapperboard size={17} />Studio</button>
          <button className={historyPage ? 'active' : ''} onClick={() => navigate('/history')}><History size={18} />History{running > 0 && <b>{running}</b>}</button>
        </nav>
        <div className="tools ml-auto flex items-center">
          <span className={`health ${online ? 'online' : ''}`}><i />{online == null ? 'Connecting' : online ? 'System online' : 'Reconnecting'}</span>
          <button className="icon" aria-label="Switch theme" title="Switch theme" onClick={() => setLight(!light)}>{light ? <Moon size={19} /> : <Sun size={19} />}</button>
        </div>
      </div>
    </header>
    <audio ref={player} onEnded={stopMusic} />
    {historyPage ? <main className="wrap history">
      <div className="flex items-center justify-between"><h1>Video history</h1><button className="primary" onClick={reset}><Plus size={19} />New video</button></div>
      {list.length === 0 ? <div className="empty">
        <Film size={38} /><h2>{online === false ? 'Reconnecting to studio' : 'No videos yet'}</h2>
        <button onClick={() => navigate('/')}><ArrowLeft size={16} /> Back to studio</button>
      </div> : list.map(item => <button className="record" key={item.id} onClick={() => navigate(`/jobs/${item.id}`)}>
        {item.stage === 'completed' ? <img alt="" src={studioPath(`/api/jobs/${item.id}/poster.png`)} /> : <span className="placeholder"><Film /></span>}
        <span className="min-w-0"><strong>{item.name || host(item)}</strong><small>{host(item)} · {humanTime(item.created)}</small></span>
        <span className="state">{status[item.stage]}{isBusy(item) && ` ${item.progress}%`}</span><ArrowUpRight size={18} />
      </button>)}
    </main> : <main className="wrap workspace">
      <form onSubmit={generate}>
        <div className="bar flex items-center justify-between">
          <h1>Create video</h1>
          {current && <button type="button" className="minor" onClick={reset}><Plus size={16} />New</button>}
        </div>
        <div className="field">
          <label htmlFor="url">Website URL</label>
          <div className="control">
            <Link2 size={19} />
            <input id="url" ref={input} placeholder="https://example.com" type="text" autoCapitalize="off"
              inputMode="url" autoComplete="url" spellCheck={false} value={url} onChange={e => { setUrl(e.target.value); setError('') }} />
            <button type="button" className="icon" title={url ? 'Clear URL' : 'Paste URL'} aria-label={url ? 'Clear URL' : 'Paste URL'}
              onClick={url ? () => { setUrl(''); setError(''); input.current?.focus() } : paste}>{url ? <X size={17} /> : <Clipboard size={16} />}</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </div>
        <div className="field">
          <label htmlFor="language">Language</label>
          <div className="control">
            <Globe2 size={18} />
            <select id="language" value={options.language} onChange={e => setOptions({ ...options, language: e.target.value as Options['language'] })}>
              <option value="auto">Auto-detect</option>
              <option value="en">English</option>
              <option value="zh">中文</option>
            </select>
            <ChevronDown className="chevron" size={17} />
          </div>
        </div>
        <fieldset>
          <legend>Soundtrack</legend>
          <div className="songs">
            {(['auto', ...trackIds] as const).map((key, index) => <div key={key} className={'song ' + (options.music === key ? 'selected' : '')}>
              {key === 'auto' ? <span className="magic"><Sparkles size={17} /></span> :
                <button aria-label={`${audio === key ? 'Pause' : 'Preview'} ${key}`} type="button" className="listen"
                  onClick={() => listen(key)}>{audio === key ? <Pause fill="currentColor" size={12} /> : <Play fill="currentColor" size={12} />}</button>}
              <label>
                {key === 'auto' ? 'Auto-select' : <>{tracks[key].label}<Wave index={index} /><small>{tracks[key].bpm} BPM</small></>}
                <input type="radio" name="music" checked={options.music === key} onChange={() => setOptions({ ...options, music: key })} />
              </label>
            </div>)}
          </div>
        </fieldset>
        <button className="primary generate" disabled={loading || (busy && !!same)}>
          {loading || (busy && same) ? <><LoaderCircle size={19} className="animate-spin" />Generating video</> :
            same ? <><RefreshCw size={18} />{ready ? 'Regenerate video' : 'Try again'}</> : <><WandSparkles size={19} />Generate video</>}
        </button>
      </form>
      <section className="preview min-w-0">
        <div className="bar flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2"><MonitorPlay size={19} />Preview</h2>
          <div className="specs">1080p <i /> 16:9 <i /> 24s <i /> 30 fps</div>
        </div>
        {current && !ready ? <div className="pending" aria-live="polite">
          {busy ? <LoaderCircle className="animate-spin" /> : <CircleAlert />}
          <h2>{status[current.stage]}</h2>
          <p>{busy ? current.name || host(current) : current.error}</p>
          {busy && <><div className="meter"><motion.div animate={{ width: `${current.progress}%` }} /></div><strong>{current.progress}%</strong></>}
        </div> : ready && current && captures ? <Player key={current.id} job={current} onPlay={stopMusic} /> :
          <div className="pending" aria-live="polite">
            {ready ? captures === undefined ? <LoaderCircle className="animate-spin" /> : <CircleAlert /> : <MonitorPlay size={32} />}
            <h2>{ready ? captures === undefined ? 'Loading captures' : 'Source screenshots unavailable' : 'No video selected'}</h2>
          </div>}
        {captures && <section className="sources">
          <div className="flex items-center justify-between gap-2">
            <h2>Website captures</h2>
            <a className="minor" href={captures.url} target="_blank" rel="noreferrer"><ArrowUpRight size={16} />Source website</a>
          </div>
          <div className="capture-grid">
            {captures.images.map((image, index) => <a key={image.file} className="capture"
              href={studioPath(`/api/jobs/${id}/${image.file}`)} target="_blank" rel="noreferrer"
              title={`Open capture ${index + 1}`}>
              <img src={studioPath(`/api/jobs/${id}/${image.file}`)} alt={image.title} loading="lazy" />
              <span>{index + 1}. {image.title}</span>
            </a>)}
          </div>
        </section>}
        {ready && current && captures && <Exports job={current} />}
      </section>
    </main>}
  </>
}
createRoot(document.getElementById('root')!).render(<App />)
