import { describe, expect, it } from 'vitest'
import { resolveTypedPath } from '../../src/renderer/src/lib/path-edit.js'

/**
 * Typing a path into the file panel's bar.
 *
 * What is typed goes to the machine untouched — `~`, `..` and a relative path
 * all mean something precise there, and the machine is the side that knows
 * what. The only decision made here is whether pressing Return is a
 * navigation at all.
 */
describe('committing a typed path', () => {
  it('goes to a path that was actually typed', () => {
    expect(resolveTypedPath('/var/log', '/home/mo')).toEqual({ commit: true, path: '/var/log' })
  })

  it('trims the whitespace around it, which is never part of a path', () => {
    expect(resolveTypedPath('  /srv/app  ', '/')).toEqual({ commit: true, path: '/srv/app' })
  })

  it('passes ~ and .. through for the machine to resolve', () => {
    expect(resolveTypedPath('~/Documents', '/tmp')).toEqual({ commit: true, path: '~/Documents' })
    expect(resolveTypedPath('../sibling', '/srv/app')).toEqual({
      commit: true,
      path: '../sibling'
    })
    expect(resolveTypedPath('relative/child', '/srv')).toEqual({
      commit: true,
      path: 'relative/child'
    })
  })

  it('does nothing when the field was emptied', () => {
    expect(resolveTypedPath('', '/home/mo').commit).toBe(false)
    expect(resolveTypedPath('   ', '/home/mo').commit).toBe(false)
  })

  it('does nothing when it is the folder already on screen', () => {
    // Clicking the bar and pressing Return is a change of mind, not a reason to
    // read the same folder from the server again.
    expect(resolveTypedPath('/home/mo', '/home/mo').commit).toBe(false)
    expect(resolveTypedPath('  /home/mo ', '/home/mo').commit).toBe(false)
    expect(resolveTypedPath('/home/mo/', '/home/mo').commit).toBe(false)
  })

  it('still goes when a relative path merely looks like the current folder', () => {
    // `home/mo` is resolved against wherever the machine thinks it is, which is
    // not necessarily the folder of the same name on screen.
    expect(resolveTypedPath('home/mo', '/home/mo').commit).toBe(true)
  })
})
