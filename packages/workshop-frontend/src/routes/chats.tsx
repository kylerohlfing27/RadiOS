import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { ChatCircle, MagnifyingGlass, Plus } from '@phosphor-icons/react'
import type { WorkspaceMetadataWithTimestamps } from '@gadgets/workshop-shared/api'
import { useAuthenticatedApi } from '../AuthContext'
import { logRpcFailure } from '../rpcErrors'
import { useDocumentTitle } from '../useDocumentTitle'
import { useRecentChats } from '../features/chats/useRecentChats'
import { UnreadBadge } from '../features/notifications/UnreadBadge'
import { formatRelativeTime } from '../utils/formatRelativeTime'

/**
 * RadiOS: every recent chat the user has, across all their workspaces, newest message first. Chats
 * started from Home live here; a chat in a workspace is labeled with it. The sidebar's Recent chats
 * list links here.
 */
export const Route = createFileRoute('/chats')({
  component: ChatsPage,
})

function ChatsPage() {
  useDocumentTitle('Chats')
  const { authenticatedApi } = useAuthenticatedApi()
  const chats = useRecentChats()
  const [workspaces, setWorkspaces] = useState<WorkspaceMetadataWithTimestamps[]>([])
  const [search, setSearch] = useState('')

  useEffect(() => {
    let cancelled = false
    authenticatedApi.listWorkspaces()
      .then((list) => { if (!cancelled) setWorkspaces(list) })
      .catch((err) => logRpcFailure('Failed to load workspaces for chats:', err))
    return () => { cancelled = true }
  }, [authenticatedApi])

  const byId = useMemo(() => new Map(workspaces.map((w) => [w.id, w])), [workspaces])
  const needle = search.trim().toLowerCase()
  const shown = (chats ?? []).filter((chat) => {
    if (!needle) return true
    const workspace = byId.get(chat.workspaceId)
    return [chat.chatTitle, chat.latestMessagePreview, workspace?.title]
      .some((text) => (text ?? '').toLowerCase().includes(needle))
  })

  return (
    <div className="mx-auto flex h-full w-full max-w-4xl flex-col px-3 sm:px-10">
      <header className="flex flex-col items-stretch gap-4 px-3 pb-3 pt-6 sm:flex-row sm:items-end sm:justify-between sm:pt-10">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-kumo-default">Chats</h1>
          <p className="mt-1 text-[13px] leading-[18px] tracking-[-0.25px] text-kumo-subtle">
            Your recent chats, newest first, including those inside workspaces.
          </p>
        </div>
        <Link
          to="/"
          className="press inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-accent-200 px-3.5 text-[14px] font-medium text-black transition-colors hover:bg-accent-200/85 sm:h-9 sm:text-[13px]"
        >
          <Plus size={14} weight="bold" />
          New chat
        </Link>
      </header>

      <div className="px-3 pb-3">
        <label className="flex h-9 items-center gap-2 rounded-lg border border-kumo-line bg-kumo-base px-3">
          <MagnifyingGlass size={14} className="shrink-0 text-kumo-subtle" aria-hidden="true" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search chats"
            aria-label="Search chats"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-kumo-default outline-none placeholder:text-kumo-inactive"
          />
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
        {chats === undefined ? (
          <div className="flex flex-col gap-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-14 rounded-lg bg-kumo-elevated animate-pulse" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-kumo-subtle">
            {needle ? 'No chats match your search.' : 'No chats yet. Start one from Home.'}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-kumo-line rounded-xl border border-kumo-line">
            {shown.map((chat) => {
              const workspace = byId.get(chat.workspaceId)
              const inWorkspace = workspace !== undefined && workspace.kind !== 'chat'
              return (
                <li key={`${chat.workspaceId}:${chat.chatId}`}>
                  <Link
                    to="/workspace/$id"
                    params={{ id: chat.workspaceId }}
                    search={{ chat: chat.chatId }}
                    className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-kumo-tint"
                  >
                    <ChatCircle size={16} className="shrink-0 text-kumo-subtle" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-baseline gap-2">
                        <span className={`truncate text-[14px] ${chat.unreadMessageCount > 0 ? 'font-semibold text-kumo-strong' : 'text-kumo-default'}`}>
                          {chat.chatTitle || 'New chat'}
                        </span>
                        {inWorkspace && (
                          <span className="shrink-0 truncate rounded bg-kumo-fill px-1.5 text-[11px] text-kumo-subtle">
                            {workspace.title}
                          </span>
                        )}
                      </div>
                      {chat.latestMessagePreview && (
                        <p className="mt-0.5 truncate text-[12px] text-kumo-subtle">{chat.latestMessagePreview}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {chat.latestActivityAt && (
                        <span className="text-[12px] text-kumo-inactive">{formatRelativeTime(chat.latestActivityAt)}</span>
                      )}
                      <UnreadBadge count={chat.unreadMessageCount} />
                    </div>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
