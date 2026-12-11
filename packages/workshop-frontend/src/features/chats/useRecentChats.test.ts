import { describe, expect, it } from 'vitest'
import { sortRecentChats, type RecentChat } from './useRecentChats'

const chat = (workspaceId: string, chatId: number, at?: number): RecentChat => ({
  workspaceId, chatId, chatTitle: `${workspaceId}/${chatId}`, unreadMessageCount: 0,
  ...(at !== undefined && { latestActivityAt: new Date(at) }),
})

describe('sortRecentChats', () => {
  it('puts the newest latest message first and chats with none last, in a stable order', () => {
    const sorted = sortRecentChats([chat('a', 0, 100), chat('b', 1), chat('c', 0, 300), chat('a', 1, 200), chat('a', 2)])
    expect(sorted.map(c => `${c.workspaceId}/${c.chatId}`)).toEqual(['c/0', 'a/1', 'a/0', 'a/2', 'b/1'])
  })
})
