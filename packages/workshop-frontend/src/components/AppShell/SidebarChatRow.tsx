import { Link } from '@tanstack/react-router'
import { ChatCircle, DotsThree, FolderSimplePlus, Star, Trash } from '@phosphor-icons/react'
import { DropdownMenu } from '@cloudflare/kumo'
import { MENU_CONTENT, MENU_ITEM, MENU_ITEM_DANGER, MENU_POSITIONER_STYLE } from '../menuStyles'
import type { WorkspaceKind, WorkspaceMetadataWithTimestamps } from '@gadgets/workshop-shared/api'
import { UnreadBadge } from '../../features/notifications/UnreadBadge'
import type { RecentChat } from '../../features/chats/useRecentChats'

/**
 * RadiOS: one row in the sidebar's Recent chats list. Opens the chat in its workspace. A chat in a
 * workspace (as the user files it) shows that workspace's title; a chat started from Home, filed as
 * a chat, can be made a workspace, favorited or deleted from the row's menu.
 */
export default function SidebarChatRow({
  chat,
  workspace,
  onTogglePin,
  onDelete,
  onSetKind,
}: {
  chat: RecentChat
  /** The chat's workspace as the user's list has it; undefined while that list loads. */
  workspace: WorkspaceMetadataWithTimestamps | undefined
  onTogglePin: (g: WorkspaceMetadataWithTimestamps) => void
  onDelete: (g: WorkspaceMetadataWithTimestamps) => void
  onSetKind: (g: WorkspaceMetadataWithTimestamps, kind: WorkspaceKind) => void
}) {
  const inWorkspace = workspace !== undefined && workspace.kind !== 'chat'
  const title = chat.chatTitle || 'New chat'
  const rowClass = 'group flex h-8 min-w-0 items-center gap-2 rounded-lg pl-1.5 pr-2.5 text-[13px] leading-[18px] tracking-[-0.25px] transition-colors'

  return (
    <Link
      to="/workspace/$id"
      params={{ id: chat.workspaceId }}
      search={{ chat: chat.chatId }}
      activeOptions={{ includeSearch: true }}
      className={`${rowClass} text-kumo-default hover:bg-kumo-tint`}
      activeProps={{ className: `${rowClass} bg-kumo-fill text-kumo-strong font-medium` }}
      title={inWorkspace ? `${title} — ${workspace.title}` : title}
    >
      <ChatCircle size={14} className="shrink-0 text-kumo-subtle" aria-hidden="true" />
      <span className={`min-w-0 flex-1 truncate ${chat.unreadMessageCount > 0 ? 'font-medium text-kumo-strong' : ''}`}>
        {title}
      </span>
      {inWorkspace && (
        <span className="max-w-[40%] shrink truncate text-[11px] text-kumo-inactive">{workspace.title}</span>
      )}

      {/* Inside the row's <Link>: stopPropagation blocks the Link's SPA handler, so preventDefault
          is needed to stop the native <a> from navigating. */}
      <div className="relative flex h-6 min-w-6 shrink-0 items-center justify-center"
        onClick={(e) => { e.stopPropagation(); e.preventDefault() }}>
        <span className="pointer-events-none group-hover:invisible group-focus-within:invisible">
          <UnreadBadge count={chat.unreadMessageCount} />
        </span>
        {workspace && !inWorkspace && (
          <DropdownMenu>
            <DropdownMenu.Trigger
              render={
                <button
                  type="button"
                  aria-label="Chat actions"
                  className="absolute inset-0 flex h-6 w-full items-center justify-center rounded-md text-kumo-subtle opacity-0 transition-[opacity,color,background-color] group-hover:opacity-100 hover:bg-kumo-fill hover:text-kumo-default focus:opacity-100"
                >
                  <DotsThree size={14} weight="bold" />
                </button>
              }
            />
            <DropdownMenu.Content className={MENU_CONTENT} style={MENU_POSITIONER_STYLE}>
              <DropdownMenu.Item onClick={() => onSetKind(workspace, 'workspace')} className={MENU_ITEM}>
                <FolderSimplePlus size={13} /> Make workspace
              </DropdownMenu.Item>
              <DropdownMenu.Item onClick={() => onTogglePin(workspace)} className={MENU_ITEM}>
                <Star size={13} weight={workspace.pinned ? 'fill' : 'regular'} />
                {workspace.pinned ? 'Unfavorite' : 'Favorite'}
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item variant="danger" onClick={() => onDelete(workspace)} className={MENU_ITEM_DANGER}>
                <Trash size={13} />
                {workspace.owner ? 'Dismiss' : 'Delete'}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu>
        )}
      </div>
    </Link>
  )
}
