import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { DemoVideos } from '../src/main/demo-video.js'
import { demoVideoName, parseVideoLimit, videoFileName, videoNameProblem } from '../src/shared/demo-video.js'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const named = (counter: number): string => demoVideoName(new Date(), counter)

describe('video names', () => {
  it('is the date, then a number of at least two digits', () => {
    const day = new Date(2026, 11, 9, 23, 59)
    expect(demoVideoName(day, 1)).toBe('20261209_demo_01.mp4')
    expect(demoVideoName(day, 100)).toBe('20261209_demo_100.mp4')
  })

  it('always ends in .mp4, once', () => {
    expect(videoFileName(' mine ')).toBe('mine.mp4')
    expect(videoFileName('mine.MP4')).toBe('mine.MP4')
    expect(videoFileName('v1.2')).toBe('v1.2.mp4')
  })

  it.each(['', '  ', '.mp4', '../up', 'a/b', 'a:b', '.hidden'])('refuses %j', (name) => {
    expect(videoNameProblem(name)).not.toBeNull()
  })

  it('accepts ordinary names', () => {
    expect(videoNameProblem('20261229_demo_01.mp4')).toBeNull()
    expect(videoNameProblem('My demo, take 2')).toBeNull()
  })
})

describe('the time limit', () => {
  it.each([['60', 60], [' 1 ', 1], ['3600', 3600]])('%j is %d seconds', (typed, seconds) => {
    expect(parseVideoLimit(typed)).toBe(seconds)
  })

  it.each(['', '0', '-5', '1.5', '3601', 'abc', '1e3'])('%j is refused', (typed) => {
    expect(parseVideoLimit(typed)).toBeNull()
  })
})

describe('DemoVideos', () => {
  let dir: string
  let videos: DemoVideos

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'moterm-video-'))
    videos = new DemoVideos(() => dir)
  })

  it('suggests number 01 in the usual folder', async () => {
    expect(await videos.suggest(null)).toEqual({ dir, name: named(1) })
  })

  it('writes the pieces in the order they came', async () => {
    const id = await videos.begin({ dir, name: 'mine' })
    await Promise.all(['a', 'b', 'c', 'd'].map((piece) => videos.write(id, bytes(piece))))
    expect(await videos.end(id, true)).toBe(join(dir, 'mine.mp4'))
    expect(await readFile(join(dir, 'mine.mp4'), 'utf8')).toBe('abcd')
  })

  it('counts up with each video that takes the suggested name', async () => {
    await videos.end(await videos.begin({ dir, name: named(1) }), true)
    const elsewhere = await mkdtemp(join(tmpdir(), 'moterm-video-'))
    expect((await videos.suggest(elsewhere)).name).toBe(named(2))
    expect((await new DemoVideos(() => elsewhere).suggest(null)).name).toBe(named(1))
  })

  it('does not use up a number on a discarded or renamed video', async () => {
    await videos.end(await videos.begin({ dir, name: named(1) }), false)
    await videos.end(await videos.begin({ dir, name: 'mine' }), true)
    expect((await videos.suggest(null)).name).toBe(named(1))
  })

  it('skips numbers that are taken', async () => {
    await writeFile(join(dir, named(1)), 'old')
    await writeFile(join(dir, named(2)), 'old')
    expect((await videos.suggest(null)).name).toBe(named(3))
  })

  it('never writes over a file', async () => {
    await writeFile(join(dir, 'mine.mp4'), 'old')
    await expect(videos.begin({ dir, name: 'mine' })).rejects.toThrow('already exists')
    expect(await readFile(join(dir, 'mine.mp4'), 'utf8')).toBe('old')
  })

  it('refuses a name that leads out of the folder', async () => {
    await expect(videos.begin({ dir, name: '../mine' })).rejects.toThrow('cannot contain')
  })

  it('says so when the folder is gone', async () => {
    await expect(videos.begin({ dir: join(dir, 'gone'), name: 'a' })).rejects.toThrow('does not exist')
  })

  it('removes a discarded video and takes no more pieces', async () => {
    const id = await videos.begin({ dir, name: 'mine' })
    await videos.write(id, bytes('a'))
    await videos.end(id, false)
    expect(await readdir(dir)).toEqual([])
    await expect(videos.write(id, bytes('b'))).rejects.toThrow('already closed')
  })
})
