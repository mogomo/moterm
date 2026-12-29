import { describe, expect, it } from 'vitest'
import { errorText } from '../../src/renderer/src/lib/error-text.js'

describe('errorText', () => {
  it('drops what Electron puts in front', () => {
    const err = new Error("Error invoking remote method 'ssh:connect': Error: Connection refused.")
    expect(errorText(err)).toBe('Connection refused.')
  })

  it('leaves everything else as it is', () => {
    expect(errorText(new Error('Error: nope'))).toBe('Error: nope')
    expect(errorText('plain')).toBe('plain')
  })
})
