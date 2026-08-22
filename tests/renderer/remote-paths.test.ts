import { describe, expect, it } from 'vitest'
import {
  basenameOf,
  cdCommandFor,
  copyIntoCwdCommand,
  moveIntoCwdCommand,
  normalizeRemotePath,
  parentOfRemotePath,
  quoteShellArgument,
  splitRemotePath
} from '../../src/renderer/src/lib/remote-path.js'

/**
 * The SFTP panel shows one path and the "cd to…" button types that same path
 * into a shell. Both depend on it being a whole, absolute path — and the second
 * one puts a server-chosen string on a command line, so the quoting matters.
 */
describe('remote paths', () => {
  it('always resolves to one absolute path', () => {
    expect(normalizeRemotePath('/var/log')).toBe('/var/log')
    expect(normalizeRemotePath('/var/log/')).toBe('/var/log')
    expect(normalizeRemotePath('var/log')).toBe('/var/log')
    expect(normalizeRemotePath('//srv//data//')).toBe('/srv/data')
    expect(normalizeRemotePath('/')).toBe('/')
    expect(normalizeRemotePath('')).toBe('/')
  })

  it('keeps the leading slash and the current folder when the path is split for display', () => {
    expect(splitRemotePath('/')).toEqual({ head: '/', tail: '' })
    expect(splitRemotePath('/var')).toEqual({ head: '/', tail: 'var' })
    expect(splitRemotePath('/var/log/nginx')).toEqual({ head: '/var/log/', tail: 'nginx' })

    // However deep it goes, the "/" that says "absolute" is in the part that is
    // shown in full, not in the part that may be truncated.
    const deep = splitRemotePath('/one/two/three/four/five/six')
    expect(deep.head.startsWith('/')).toBe(true)
    expect(deep.tail).toBe('six')
    expect(deep.head + deep.tail).toBe('/one/two/three/four/five/six')
  })

  it('walks up to the root and stops there', () => {
    expect(parentOfRemotePath('/var/log/nginx')).toBe('/var/log')
    expect(parentOfRemotePath('/var')).toBe('/')
    expect(parentOfRemotePath('/')).toBe('/')
  })

  it('quotes a path as a single shell word', () => {
    expect(quoteShellArgument('/tmp/plain')).toBe("'/tmp/plain'")
    expect(quoteShellArgument('/tmp/with space')).toBe("'/tmp/with space'")
    expect(quoteShellArgument("/tmp/it's here")).toBe("'/tmp/it'\\''s here'")
  })

  it('cannot be talked into running a second command', () => {
    // A directory name is chosen by whoever runs the server. None of these may
    // escape the quotes and become anything the shell would execute.
    for (const hostile of ['/tmp/; rm -rf ~', '/tmp/$(id)', '/tmp/`id`', "/tmp/'; id; '"]) {
      const line = cdCommandFor(hostile)
      expect(line.startsWith("cd -- '")).toBe(true)
      expect(line.endsWith("'\n")).toBe(true)
      // Every quote in the body is part of the escape sequence, never a bare
      // one that would end the word early.
      expect(line.slice(7, -2).replace(/'\\''/g, '')).not.toContain("'")
    }
  })

  it('sends an ordinary cd for an ordinary folder', () => {
    expect(cdCommandFor('/var/log/')).toBe("cd -- '/var/log'\n")
  })
})

/**
 * Dropping files on a terminal ends in a command typed into that terminal's
 * shell, because the shell is the only thing that knows where it is. That puts
 * server-chosen and Finder-chosen names on a command line, so the same quoting
 * rules apply here as they do to `cd`.
 */
describe('putting dropped files into a shell\'s own folder', () => {
  it('takes the last segment of a path, remote or local', () => {
    expect(basenameOf('/var/log/nginx/access.log')).toBe('access.log')
    expect(basenameOf('/Users/mo/Desktop/report.pdf')).toBe('report.pdf')
    expect(basenameOf('/srv/data/')).toBe('data')
    expect(basenameOf('plain.txt')).toBe('plain.txt')
  })

  it('copies into the folder the shell is in, not one MOTERM guessed at', () => {
    // `.` and never an absolute path: the shell resolves it to wherever the
    // person actually is, which is the one thing this side cannot know.
    expect(copyIntoCwdCommand(['/srv/app/config.yml'])).toBe("cp -R -- '/srv/app/config.yml' .\n")
    expect(copyIntoCwdCommand(['/a/one', '/a/two'])).toBe("cp -R -- '/a/one' '/a/two' .\n")
  })

  it('moves what was uploaded into place and takes the staging folder away', () => {
    const line = moveIntoCwdCommand(['/tmp/moterm-drop-ab12/x.txt'], '/tmp/moterm-drop-ab12')
    expect(line).toBe(
      "mv -- '/tmp/moterm-drop-ab12/x.txt' . ; rmdir -- '/tmp/moterm-drop-ab12' 2>/dev/null\n"
    )
  })

  it('cannot be talked into running a second command by a filename', () => {
    for (const hostile of ['/tmp/; rm -rf ~', '/tmp/$(id)', '/tmp/`id`', "/tmp/'; id; '"]) {
      const copy = copyIntoCwdCommand([hostile])
      const moved = moveIntoCwdCommand([hostile], '/tmp/staging')

      expect(copy.startsWith("cp -R -- '")).toBe(true)
      expect(copy.endsWith("' .\n")).toBe(true)
      expect(moved.startsWith("mv -- '")).toBe(true)

      // Whatever the name contains — `$(...)`, backticks, a semicolon — it sits
      // inside single quotes, where a shell reads all of it as text. The one
      // thing that would break that is a bare quote, so once the escape
      // sequences are taken out every quote left has to still have its pair.
      for (const line of [copy, moved]) {
        const quotes = line.replace(/'\\''/g, '').split("'").length - 1
        expect(quotes % 2).toBe(0)
      }
    }
  })
})
