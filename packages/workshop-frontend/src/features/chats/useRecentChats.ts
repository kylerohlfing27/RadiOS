// RadiOS: the user's recent chats across all their workspaces, newest message first, for the
// sidebar's Recent chats list and the Chats page. A subscription of its own to the "recent" unread
// scope (see UnreadStateScope), apart from UnreadStateBridge's single active-view scope, so the
// list stays live whatever page is open.

import { useEffect, useState } from 'react'
import { RpcTarget, type RpcStub } from 'capnweb'
import type {
  ChatReadState,
  UnreadStateSubscriber,
  UnreadThread,
  UserUnreadState,
} from '@gadgets/workshop-shared/api'
import { useAuthenticatedApi } from '../../AuthContext'
import { logRpcFailure } from '../../rpcErrors'

/** One recent chat: where it is, its title and latest message, and how much of it is unread. */
export type RecentChat = Pick<UnreadThread,
  'workspaceId' | 'chatId' | 'chatTitle' | 'latestMessagePreview' | 'latestActivityAt' |
  'unreadMessageCount' | 'working'>

const chatKey = (chat: { workspaceId: string, chatId: number }) => `${chat.workspaceId}:${chat.chatId}`

/** Newest latest message first; chats with none yet last, then by key for a stable order. */
export function sortRecentChats(chats: RecentChat[]): RecentChat[] {
  return chats.toSorted((a, b) =>
    (b.latestActivityAt?.getTime() ?? -Infinity) - (a.latestActivityAt?.getTime() ?? -Infinity) ||
    chatKey(a).localeCompare(chatKey(b)))
}

function asRecentChat(chat: ChatReadState | UnreadThread): RecentChat | null {
  if (!('chatTitle' in chat)) return null
  const { workspaceId, chatId, chatTitle, latestMessagePreview, latestActivityAt, unreadMessageCount, working } = chat
  return { workspaceId, chatId, chatTitle, latestMessagePreview, latestActivityAt, unreadMessageCount, working }
}

class RecentChatsSubscriber extends RpcTarget implements UnreadStateSubscriber {
  constructor(
    private readonly onSnapshot: (chats: RecentChat[]) => void,
    private readonly onChat: (workspaceId: string, chatId: number, chat: RecentChat | null) => void,
    private readonly onReleased: () => void,
  ) {
    super()
  }
  async updated(state: UserUnreadState): Promise<void> {
    this.onSnapshot(state.chats.map(asRecentChat).filter(chat => chat !== null))
  }
  async chatUpdated(workspaceId: string, chatId: number, chat: ChatReadState | UnreadThread | null): Promise<void> {
    this.onChat(workspaceId, chatId, chat && asRecentChat(chat))
  }
  async summaryUpdated(): Promise<void> {}
  [Symbol.dispose]() {
    this.onReleased()
  }
}

/**
 * The user's recent chats, newest first, or undefined until the first snapshot arrives. Resubscribes
 * when the server lets the subscription go and retries, backing off, when subscribing fails.
 */
export function useRecentChats(): RecentChat[] | undefined {
  const { authenticatedApi } = useAuthenticatedApi()
  const [chats, setChats] = useState<RecentChat[] | undefined>(undefined)

  useEffect(() => {
    let active = true
    let subscription: RpcStub<{}> | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let retryDelay = 1_000
    let generation = 0

    const subscribe = () => {
      clearTimeout(retryTimer)
      retryTimer = undefined
      if (!active) return
      const current = ++generation
      subscription?.[Symbol.dispose]()
      const subscriber = new RecentChatsSubscriber(
        (snapshot) => {
          if (!active || current !== generation) return
          retryDelay = 1_000
          setChats(sortRecentChats(snapshot))
        },
        (workspaceId, chatId, chat) => {
          if (!active || current !== generation) return
          setChats(previous => {
            if (!previous) return previous
            const rest = previous.filter(item => item.workspaceId !== workspaceId || item.chatId !== chatId)
            return sortRecentChats(chat ? [...rest, chat] : rest)
          })
        },
        () => {
          if (active && current === generation) retryTimer = setTimeout(subscribe, retryDelay)
        },
      )
      const next = authenticatedApi.subscribeToUnreadState(
        'recent', subscriber as unknown as RpcStub<UnreadStateSubscriber>)
      subscription = next
      next.then(undefined, (cause) => {
        if (!active || current !== generation) return
        logRpcFailure('Recent chats subscription failed:', cause)
        retryTimer = setTimeout(subscribe, retryDelay)
        retryDelay = Math.min(retryDelay * 2, 30_000)
      })
    }

    subscribe()
    return () => {
      active = false
      clearTimeout(retryTimer)
      subscription?.[Symbol.dispose]()
    }
  }, [authenticatedApi])

  return chats
}
