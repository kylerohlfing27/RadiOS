// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { getStoredShowThinkingTraces, persistShowThinkingTraces, resolveShowThinkingTraces } from './thinkingTraces'

afterEach(() => window.localStorage.clear())

describe('thinking traces', () => {
  it('follows the deployment default until the user chooses, then the user', () => {
    expect(getStoredShowThinkingTraces()).toBeNull()
    expect(resolveShowThinkingTraces(getStoredShowThinkingTraces(), false)).toBe(false)
    expect(resolveShowThinkingTraces(getStoredShowThinkingTraces(), true)).toBe(true)

    persistShowThinkingTraces(true)
    expect(resolveShowThinkingTraces(getStoredShowThinkingTraces(), false)).toBe(true)
    persistShowThinkingTraces(false)
    expect(resolveShowThinkingTraces(getStoredShowThinkingTraces(), true)).toBe(false)
  })

  it('shows thinking while no deployment default is known', () => {
    expect(resolveShowThinkingTraces(null, undefined)).toBe(true)
  })

  it('ignores a stored value that is neither true nor false', () => {
    window.localStorage.setItem('showThinkingTraces', 'maybe')
    expect(getStoredShowThinkingTraces()).toBeNull()
  })
})
