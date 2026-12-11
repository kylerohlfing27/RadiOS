// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { applyTabOrder, loadTabOrder, moveTab, saveTabOrder } from './tabOrder'

afterEach(() => window.localStorage.clear())
const tabs = (...ids: string[]) => ids.map((id) => ({ id }))

describe('tab order', () => {
  it('keeps the saved order, with tabs it does not name after, in their own order', () => {
    expect(applyTabOrder(tabs('a', 'b', 'c', 'd'), ['c', 'a']).map((t) => t.id)).toEqual(['c', 'a', 'b', 'd'])
    expect(applyTabOrder(tabs('a', 'b'), []).map((t) => t.id)).toEqual(['a', 'b'])
  })

  it('moves a tab before or after another', () => {
    expect(moveTab(['a', 'b', 'c', 'd'], 'd', 'b', false)).toEqual(['a', 'd', 'b', 'c'])
    expect(moveTab(['a', 'b', 'c', 'd'], 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveTab(['a', 'b'], 'a', 'a', true)).toEqual(['a', 'b'])
    expect(moveTab(['a', 'b'], 'x', 'a', true)).toEqual(['a', 'b'])
  })

  it('works with numeric workpiece ids', () => {
    expect(applyTabOrder([{ id: 4 }, { id: 5 }, { id: 8 }], [8, 4]).map((t) => t.id)).toEqual([8, 4, 5])
    expect(moveTab([4, 5, 8], 8, 4, false)).toEqual([8, 4, 5])
  })

  it('saves and loads per workspace, and reads nothing from a bad entry', () => {
    saveTabOrder('w1', ['b', 'a'])
    expect(loadTabOrder('w1')).toEqual(['b', 'a'])
    expect(loadTabOrder('w2')).toEqual([])
    window.localStorage.setItem('radios:workspace-tab-order:w3', '{not json')
    expect(loadTabOrder('w3')).toEqual([])
  })
})
