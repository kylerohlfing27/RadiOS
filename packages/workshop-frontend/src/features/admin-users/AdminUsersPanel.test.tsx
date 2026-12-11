// @vitest-environment jsdom
/* eslint-disable react/react-in-jsx-scope */

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RpcStub } from 'capnweb'
import type { AdminApi, AdminUserPage, AdminUserRecord } from '@gadgets/workshop-shared/api'
import { formatFullTimestamp } from '../../utils/formatTimestamp'
import { AdminUsersPanel, USER_SEARCH_DELAY_MS, USERS_PAGE_SIZE } from './AdminUsersPanel'

const testGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
const previousActEnvironment = testGlobal.IS_REACT_ACT_ENVIRONMENT
testGlobal.IS_REACT_ACT_ENVIRONMENT = true
afterAll(() => {
  if (previousActEnvironment === undefined) delete testGlobal.IS_REACT_ACT_ENVIRONMENT
  else testGlobal.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment
})

const CREATED = new Date('2026-10-01T09:00:00Z')
const LAST_LOGIN = new Date('2026-12-10T15:00:00Z')

const user = (patch: Partial<AdminUserRecord> = {}): AdminUserRecord => ({
  id: 'ada@example.test',
  name: 'Ada Lovelace',
  created: CREATED,
  lastLogin: LAST_LOGIN,
  isAdmin: false,
  ...patch,
})

const testPage = (users: AdminUserRecord[], nextCursor?: string): AdminUserPage =>
  nextCursor === undefined ? { users } : { users, nextCursor }

const type = (element: HTMLInputElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value)
  element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
})

const click = (element: HTMLElement) => act(async () => { element.click() })

const button = (name: string) => {
  const element = [...document.body.querySelectorAll('button')]
    .find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name)
  if (!element) throw new Error(`no button ${name}`)
  return element
}

const cells = (row: Element) => [...row.querySelectorAll('td')].map((td) => td.textContent)

describe('AdminUsersPanel', () => {
  let container: HTMLDivElement
  let root: Root

  const render = async (
    listUsers: AdminApi['listUsers'],
    onShowActivity?: (userId: string) => void,
  ) => {
    const admin = { listUsers: vi.fn<AdminApi['listUsers']>(listUsers) }
    await act(async () => {
      root.render(
        <AdminUsersPanel admin={admin as unknown as RpcStub<AdminApi>} onShowActivity={onShowActivity} />,
      )
    })
    return admin
  }

  const rows = () => [...container.querySelectorAll('tbody tr')]
  const search = () => container.querySelector<HTMLInputElement>('input[aria-label="Search users"]')!

  beforeEach(() => {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('lists each user with their id, role and times', async () => {
    const admin = await render(async () => testPage([
      user({ id: 'admin@example.test', name: 'Grace Hopper', isAdmin: true }),
      user({ created: undefined, lastLogin: undefined }),
    ]))

    expect(admin.listUsers).toHaveBeenCalledWith({ query: undefined, cursor: undefined, limit: USERS_PAGE_SIZE })
    expect(rows().map(cells)).toEqual([
      ['Grace Hopperadmin@example.test', 'Admin', formatFullTimestamp(CREATED), formatFullTimestamp(LAST_LOGIN)],
      ['Ada Lovelaceada@example.test', '', 'Not recorded', 'Not recorded'],
    ])
  })

  // A user's name is their id until they next start a session, and it is not shown twice.
  it('shows an id once when the name is the id', async () => {
    await render(async () => testPage([user({ name: 'ada@example.test' })]))
    expect(cells(rows()[0])[0]).toBe('ada@example.test')
  })

  it('searches once typing pauses, from the first page', async () => {
    vi.useFakeTimers()
    const admin = await render(async (options) => options?.cursor === 'page-2'
      ? testPage([user({ id: 'zed@example.test', name: 'Zed' })])
      : testPage([user()], 'page-2'))
    await click(button('Next'))
    expect(admin.listUsers).toHaveBeenLastCalledWith({ query: undefined, cursor: 'page-2', limit: USERS_PAGE_SIZE })

    await type(search(), 'a')
    await type(search(), ' ada ')
    await act(() => vi.advanceTimersByTimeAsync(USER_SEARCH_DELAY_MS - 1))
    expect(admin.listUsers).toHaveBeenCalledTimes(2)
    await act(() => vi.advanceTimersByTimeAsync(1))

    expect(admin.listUsers).toHaveBeenCalledTimes(3)
    expect(admin.listUsers).toHaveBeenLastCalledWith({ query: 'ada', cursor: undefined, limit: USERS_PAGE_SIZE })
  })

  it('says when a search matches no one', async () => {
    vi.useFakeTimers()
    await render(async (options) => testPage(options?.query ? [] : [user()]))
    await type(search(), 'nobody')
    await act(() => vi.advanceTimersByTimeAsync(USER_SEARCH_DELAY_MS))
    expect(cells(rows()[0])).toEqual(['No users match this search.'])
  })

  it('turns pages forward through cursors and back through those used', async () => {
    const admin = await render(async (options) => options?.cursor === 'page-2'
      ? testPage([user({ id: 'zed@example.test', name: 'Zed' })])
      : testPage([user()], 'page-2'))
    expect(button('Previous').disabled).toBe(true)

    await click(button('Next'))
    expect(cells(rows()[0])[0]).toBe('Zedzed@example.test')
    expect(button('Next').disabled).toBe(true)
    expect(container.textContent).toContain('Page 2')

    await click(button('Previous'))
    expect(admin.listUsers).toHaveBeenLastCalledWith({ query: undefined, cursor: undefined, limit: USERS_PAGE_SIZE })
    expect(cells(rows()[0])[0]).toBe('Ada Lovelaceada@example.test')
  })

  it('offers a retry when the list fails to load', async () => {
    let fail = true
    const admin = await render(async () => {
      if (fail) throw new Error('offline')
      return testPage([user()])
    })
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Couldn’t load the users.')

    fail = false
    await click(button('Retry'))
    expect(admin.listUsers).toHaveBeenCalledTimes(2)
    expect(rows()).toHaveLength(1)
  })

  it('opens a user’s admin activity only where there is an Audit tab', async () => {
    const onShowActivity = vi.fn<(userId: string) => void>()
    await render(async () => testPage([user()]), onShowActivity)
    await click(button('Show admin activity about Ada Lovelace'))
    expect(onShowActivity).toHaveBeenCalledWith('ada@example.test')

    act(() => root.unmount())
    root = createRoot(container)
    await render(async () => testPage([user()]))
    expect(container.textContent).not.toContain('Activity')
  })
})
