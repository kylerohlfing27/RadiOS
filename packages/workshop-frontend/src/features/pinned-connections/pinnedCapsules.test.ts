import { describe, expect, it } from 'vitest'
import type { CapsuleSpecifier, PinnedConnection } from '@gadgets/workshop-shared/api'
import { appendPinnedCapsules, createPinnedCapsules, pinsMentionedIn, type PinnedCapsule } from './pinnedCapsules'

const capsule = (gatekeeperId: number, title: string): PinnedCapsule =>
  ({ gatekeeperId, description: description(title), vendorId: 'microsoft' })

const description = (title: string) =>
  ({ title, url: `https://example.test/${title}`, snippet: '', suggestedBindingName: 'RESOURCE', tsType: 'unknown' })

const pin = (id: string, accountId: number): PinnedConnection =>
  ({ id, accountId, vendorId: 'microsoft', resourceUrl: `https://outlook.office.com/${id}`, title: id, pinnedAt: new Date(0) })

describe('appendPinnedCapsules', () => {
  it('leaves a message alone when nothing is pinned', () => {
    expect(appendPinnedCapsules('hello', [], [])).toEqual({ message: 'hello', capsules: [] })
  })

  it('puts pinned capsules on their own line, after the message and its own capsules', () => {
    const own: CapsuleSpecifier = { ...capsule(1, 'Doc'), position: 5, length: 3 }
    const result = appendPinnedCapsules('read [0] now', [own], [capsule(7, 'Calendar'), capsule(8, 'Mail')])
    expect(result.message).toBe('read [0] now\n\n[1] [2]')
    expect(result.capsules[0]).toBe(own)
    for (const [index, specifier] of result.capsules.slice(1).entries()) {
      expect(result.message.slice(specifier.position, specifier.position + specifier.length)).toBe(`[${index + 1}]`)
    }
    expect(result.capsules.slice(1).map(({ gatekeeperId }) => gatekeeperId)).toEqual([7, 8])
  })

  it('needs no separator before an empty message', () => {
    expect(appendPinnedCapsules('', [], [capsule(7, 'Calendar')]).message).toBe('[0]')
  })
})

// An overseer whose newGatekeeper() answers the way a pipelined capnweb call does: a promise of
// the stub that also carries getId() and describe(), or a rejection for an account that's gone.
const overseer = (refused: Set<number>) => {
  let nextId = 100
  const disposed: number[] = []
  const stub = {
    newGatekeeper: (accountId: number, url: string) => {
      const id = nextId++
      const created = refused.has(accountId)
        ? Promise.reject(new Error('No such account.'))
        : Promise.resolve({ [Symbol.dispose]: () => disposed.push(id) })
      created.catch(() => {})
      return Object.assign(created, {
        getId: () => created.then(() => id),
        describe: () => created.then(() => description(url)),
      })
    },
  }
  return { stub: stub as never, disposed }
}

describe('createPinnedCapsules', () => {
  it('creates a connection for each pin, in order, and releases the stubs', async () => {
    const { stub, disposed } = overseer(new Set())
    const { attached, failed } = await createPinnedCapsules(stub, [pin('calendar', 3), pin('mail', 3)])
    expect(failed).toEqual([])
    expect(attached.map(({ gatekeeperId, vendorId }) => [gatekeeperId, vendorId])).toEqual([[100, 'microsoft'], [101, 'microsoft']])
    expect(disposed.toSorted()).toEqual([100, 101])
  })

  it('reports a pin that can no longer connect without dropping the others', async () => {
    const { stub } = overseer(new Set([5]))
    const gone = pin('gone', 5)
    const { attached, failed } = await createPinnedCapsules(stub, [gone, pin('calendar', 3)])
    expect(failed).toEqual([gone])
    expect(attached).toHaveLength(1)
  })
})

describe('pinsMentionedIn', () => {
  const hubspot = { vendorId: 'hubspot', title: 'HubSpot (read-only)' }
  const outlook = { vendorId: 'microsoft', title: 'Outlook' }
  const portal = { vendorId: 'mcpportal', title: 'Radius Portal' }
  const linear = { vendorId: 'linear', title: 'Linear' }
  const pins = [hubspot, outlook, portal, linear]

  it('attaches nothing to a message that names no platform', () => {
    expect(pinsMentionedIn('How are you doing today?', pins)).toEqual([])
    expect(pinsMentionedIn('Summarize my email and this week\'s deals', pins)).toEqual([])
  })

  it('attaches the pins whose platform the message names, ignoring case', () => {
    expect(pinsMentionedIn('Pull this data from HubSpot', pins)).toEqual([hubspot])
    expect(pinsMentionedIn('check my outlook inbox and hubspot deals', pins)).toEqual([hubspot, outlook])
    expect(pinsMentionedIn('What is in SharePoint for Q3?', pins)).toEqual([outlook])
    expect(pinsMentionedIn('Ask the radius portal about it', pins)).toEqual([portal])
  })

  it('names a connector added later by its display name, without any alias', () => {
    const salesforce = { vendorId: 'sfdc', title: 'Accounts' }
    const names = new Map([['sfdc', 'Salesforce (read-only)'], ['hubspot', 'HubSpot (read-only)']])
    expect(pinsMentionedIn('Pull the account from Salesforce', [salesforce, hubspot], names)).toEqual([salesforce])
    expect(pinsMentionedIn('Pull the account', [salesforce], names)).toEqual([])
  })

  it('needs the whole name, and more than an ordinary word for Linear', () => {
    expect(pinsMentionedIn('hubspotting', pins)).toEqual([])
    expect(pinsMentionedIn('Is this growth linear?', pins)).toEqual([])
    expect(pinsMentionedIn('Is this growth linear?', pins, new Map([['linear', 'Linear']]))).toEqual([])
    expect(pinsMentionedIn('Open a Linear issue for this', pins)).toEqual([linear])
  })
})
