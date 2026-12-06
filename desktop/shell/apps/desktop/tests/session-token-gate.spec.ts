import { describe, expect, it } from 'vitest'
import { decideRememberedSessionAdmit } from '../src/session-token-gate.ts'

describe('decideRememberedSessionAdmit', () => {
  it('keeps a valid or skipped probe in the workspace', () => {
    expect(decideRememberedSessionAdmit('valid')).toBe('admit')
    expect(decideRememberedSessionAdmit('skipped')).toBe('admit')
  })

  it('forces re-login when the gateway rejected the remembered token', () => {
    expect(decideRememberedSessionAdmit('expired')).toBe('relogin')
  })
})
