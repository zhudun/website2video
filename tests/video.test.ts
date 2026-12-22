import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import test from 'node:test'
import { blackCheck, ffmpeg } from '../server/video.ts'

test('dark branded outro passes, continuous black fails', async () => {
  for (const [color, expectBlack] of [['0x0e1914', false], ['black', true]] as const) {
    const { stderr } = await promisify(execFile)(ffmpeg, [
      '-nostdin', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=10:d=4`,
      '-vf', blackCheck, '-f', 'null', '-',
    ], { windowsHide: true })
    assert.equal(stderr.includes('black_start:'), expectBlack, color)
  }
})
