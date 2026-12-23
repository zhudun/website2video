import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'

await mkdir('out', { recursive: true })
const archive = 'out/website2video.tar.gz'
const entries = ['dist', 'server', 'shared.ts', 'package.json', 'package-lock.json',
  'assets/music', '.env.example', 'deploy', 'tools/smoke.ts', 'tools/capture.ts']
execFileSync('tar', ['-czf', archive, ...entries])
const paths = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split(/\r?\n/)
if (!paths.includes('dist/index.html') || !paths.includes('server/worker.ts') ||
    paths.some(p => !entries.some(entry => p === entry || p.startsWith(`${entry}/`)) ||
      /(^|\/)(\.env|data|node_modules|\.git|out|output)(\/|$)/.test(p))) {
  throw new Error('Unexpected files in deployment archive.')
}
console.log(`Created ${archive} (${paths.length} entries).`)
