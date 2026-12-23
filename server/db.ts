import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Job, Options, Stage } from '../shared.ts'
import { captureManifest } from './sources.ts'

const root = resolve(process.env.DATA_DIR || 'data')
export const jobs = resolve(root, 'jobs')
mkdirSync(jobs, { recursive: true })
export const db = new DatabaseSync(resolve(root, 'app.db'))
db.exec(`
  PRAGMA busy_timeout=5000;
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, url TEXT NOT NULL,
    music TEXT, language TEXT, stage TEXT NOT NULL DEFAULT 'queued',
    progress INTEGER DEFAULT 0, created INTEGER, finished INTEGER,
    name TEXT DEFAULT '', caption TEXT DEFAULT '', track TEXT, error TEXT DEFAULT '',
    site TEXT, story TEXT
  );
  CREATE INDEX IF NOT EXISTS owner_jobs ON jobs(owner, created);
`)
const fields = 'id, url, music, language, stage, progress, created, finished, name, caption, track, error'

export function getJob(id: string, owner: string) {
  return db.prepare(`SELECT ${fields} FROM jobs WHERE id=? AND owner=?`).get(id, owner) as Job | undefined
}
export function history(owner: string) {
  return db.prepare(`SELECT ${fields} FROM jobs WHERE owner=? ORDER BY created DESC LIMIT 50`).all(owner) as Job[]
}
export function getCaptures(id: string, owner: string) {
  const row = db.prepare('SELECT site,stage FROM jobs WHERE id=? AND owner=?').get(id, owner)
  return row?.site && row.stage !== 'failed' ? captureManifest(JSON.parse(String(row.site))) : null
}
export function enqueue(owner: string, url: string, options: Options) {
  const id = randomUUID()
  db.prepare('INSERT INTO jobs(id,owner,url,music,language,created) VALUES(?,?,?,?,?,?)')
    .run(id, owner, url, options.music, options.language, Date.now())
  return getJob(id, owner)!
}
export function advance(id: string, stage: Stage, progress: number, error = '') {
  const finished = ['completed', 'failed'].includes(stage) ? Date.now() : null
  db.prepare('UPDATE jobs SET stage=?,progress=?,finished=?,error=? WHERE id=?')
    .run(stage, progress, finished, error, id)
}
