import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { DemoStore } from '../src/main/store/demo.js'
import { ALL_AT_ONCE, DEMO_FILE_HEADER, demoPrefs, parseDemoStatements } from '../src/shared/demo-statements.js'

describe('DemoStore', () => {
  let dir: string
  let store: DemoStore

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'moterm-demo-'))
    store = new DemoStore(dir)
  })

  it('creates the file with only its title line the first time', async () => {
    const { path, text } = await store.read()
    expect(text).toBe('# List of statements to print as if you type each and run.\n')
    expect(await readFile(path, 'utf8')).toBe(DEMO_FILE_HEADER)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect(parseDemoStatements(text)).toEqual([])
  })

  it('never replaces a file that is already there', async () => {
    const { path } = await store.read()
    await writeFile(path, 'select 1;\n')
    expect((await store.read()).text).toBe('select 1;\n')
    expect((await new DemoStore(dir).read()).text).toBe('select 1;\n')
  })

  it('leaves alone a file it cannot read, rather than starting it again', async () => {
    const blocked = join(dir, 'file-not-folder')
    await writeFile(blocked, 'x')
    await expect(new DemoStore(blocked).read()).rejects.toThrow()
  })

  it('gives back what was saved', async () => {
    await store.write('# mine\nls\n')
    expect((await store.read()).text).toBe('# mine\nls\n')
  })
})

describe('demoPrefs', () => {
  it('keeps what the panel can produce', () => {
    const chosen = { speed: 15, color: '#ff8000', bold: true, customColors: ['#123456'] }
    expect(demoPrefs(chosen)).toEqual(chosen)
  })

  it('falls back to 5 a second, the default colour and regular for anything else', () => {
    const plain = { speed: 5, color: null, bold: false, customColors: [] }
    expect(demoPrefs(undefined)).toEqual(plain)
    expect(demoPrefs({ speed: ALL_AT_ONCE }).speed).toBe(ALL_AT_ONCE)
    for (const speed of [-1, 1e9, NaN, '9']) expect(demoPrefs({ speed }).speed).toBe(5)
    expect(demoPrefs({ color: 'red;}', bold: 'yes', customColors: ['x', 7] })).toEqual(plain)
  })
})

describe('parseDemoStatements', () => {
  it('takes one statement from each line and skips notes and blanks', () => {
    expect(parseDemoStatements('# title\n\nls -l\r\n   \n  # note\nselect 1;  \n')).toEqual([
      'ls -l',
      'select 1;'
    ])
  })

  it('keeps indentation and a # that is not at the start', () => {
    expect(parseDemoStatements('select a,\n  b -- #2\nfrom t;')).toEqual([
      'select a,',
      '  b -- #2',
      'from t;'
    ])
  })

  it('never lets a character through that a shell would take for a key', () => {
    expect(parseDemoStatements('a\tb\nc\u001b[Ad\u0003\n\u0007\n')).toEqual(['a  b', 'c[Ad'])
  })
})
