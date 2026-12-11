import { logRpcFailure } from '../../rpcErrors'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  ArrowRight,
  CaretDown,
  MagnifyingGlass,
  Plus,
  Star,
} from '@phosphor-icons/react'
import { openCommandPalette } from './commandPaletteBus'
import { useKumoToastManager } from '@cloudflare/kumo'
import { RpcTarget, type RpcStub } from 'capnweb'
import {
  WorkspaceMetadataWithTimestamps,
  Overseer,
  AiChatAuthorInfo,
  NotificationMute,
  type WorkspaceKind,
  type WorkspacesSubscriber,
} from '@gadgets/workshop-shared/api'
import { useAuthenticatedApi } from '../../AuthContext'
import ShareModal from '../../ShareModal'
import DeleteConfirmationDialog from '../DeleteConfirmationDialog'
import SidebarGadgetRow from './SidebarGadgetRow'
import SidebarChatRow from './SidebarChatRow'
import { useRecentChats } from '../../features/chats/useRecentChats'

// Cap on items shown in the Recent workspaces list before the user clicks through to /workspaces.
const RECENT_INITIAL_LIMIT = 5

/** Whether the user's list files `g` as a workspace (RadiOS): unfiled ones count as workspaces. */
export function isWorkspaceKind(g: Pick<WorkspaceMetadataWithTimestamps, 'kind'>): boolean {
  return g.kind !== 'chat'
}

// Applies the user's workspace listing as the server sends it (see subscribeToWorkspaces()).
class SidebarWorkspacesSubscriber extends RpcTarget implements WorkspacesSubscriber {
  constructor(
    private readonly onSnapshot: (list: WorkspaceMetadataWithTimestamps[]) => void,
    private readonly onUpdated: (id: string, workspace: WorkspaceMetadataWithTimestamps | null) => void,
  ) {
    super()
  }
  async snapshot(list: WorkspaceMetadataWithTimestamps[]): Promise<void> {
    this.onSnapshot(list)
  }
  async updated(id: string, workspace: WorkspaceMetadataWithTimestamps | null): Promise<void> {
    this.onUpdated(id, workspace)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Shape of the workspaces state shared between the rail's pinned tools (search) and the scrolling
// lists (Favorites / Recent workspaces). Centralized here so both sibling components subscribe to
// the same data and the dialog state has a single owner.
// ─────────────────────────────────────────────────────────────────────────────
type WorkspacesContextValue = {
  // Search query, lifted up so the input lives in the pinned area but filters the scrolling lists.
  search: string
  setSearch: (v: string) => void

  gadgets: WorkspaceMetadataWithTimestamps[]
  gadgetsLoading: boolean
  favorites: WorkspaceMetadataWithTimestamps[]
  recent: WorkspaceMetadataWithTimestamps[]

  onTogglePin: (g: WorkspaceMetadataWithTimestamps) => void
  onRename: (g: WorkspaceMetadataWithTimestamps, newTitle: string) => void
  onShare: (g: WorkspaceMetadataWithTimestamps) => void
  onNotificationMuteChange: (g: WorkspaceMetadataWithTimestamps, mute: NotificationMute | undefined) => void
  onDelete: (g: WorkspaceMetadataWithTimestamps) => void
  /** File `g` as a chat or a workspace in the user's list (RadiOS). */
  onSetKind: (g: WorkspaceMetadataWithTimestamps, kind: WorkspaceKind) => void
  /** Make an empty workspace and open it (RadiOS). */
  onNewWorkspace: () => void
}

const WorkspacesContext = createContext<WorkspacesContextValue | null>(null)

function useWorkspacesContext(): WorkspacesContextValue {
  const ctx = useContext(WorkspacesContext)
  if (!ctx) throw new Error('Sidebar workspaces components must be rendered inside SidebarWorkspacesProvider')
  return ctx
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Provider: owns all the data + mutation handlers, plus the share / delete dialogs. Renders its
 * children inside its context so SidebarWorkspacesTools and SidebarWorkspacesLists can be placed
 * independently in the parent layout (pinned vs. scrolling areas).
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function SidebarWorkspacesProvider({ children }: { children: ReactNode }) {
  const { authenticatedApi } = useAuthenticatedApi()
  const toasts = useKumoToastManager()

  const [gadgets, setGadgets] = useState<WorkspaceMetadataWithTimestamps[]>([])
  const [gadgetsLoading, setGadgetsLoading] = useState(true)

  const [search, setSearch] = useState('')

  // Delete / share dialog state (workspaces).
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceMetadataWithTimestamps | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [shareTarget, setShareTarget] = useState<WorkspaceMetadataWithTimestamps | null>(null)
  const [shareOverseer, setShareOverseer] = useState<{ stub: RpcStub<Overseer> } | null>(null)
  const [currentUser, setCurrentUser] = useState<AiChatAuthorInfo | null>(null)

  useEffect(() => {
    authenticatedApi.whoami().then(setCurrentUser).catch(() => {})
  }, [authenticatedApi])

  // The user's workspaces, kept live (RadiOS: so new chats and refiled ones show without a reload).
  useEffect(() => {
    let cancelled = false
    setGadgetsLoading(true)
    const subscriber = new SidebarWorkspacesSubscriber(
      (list) => {
        if (cancelled) return
        setGadgets(list)
        setGadgetsLoading(false)
      },
      (id, workspace) => {
        if (cancelled) return
        setGadgets((prev) => {
          const rest = prev.filter((x) => x.id !== id)
          return workspace ? [...rest, workspace] : rest
        })
      },
    )
    const subscription = authenticatedApi.subscribeToWorkspaces(
      subscriber as unknown as RpcStub<WorkspacesSubscriber>)
    subscription.then(undefined, (err) => {
      logRpcFailure('Failed to load workspaces for sidebar:', err)
      if (!cancelled) setGadgetsLoading(false)
    })
    return () => {
      cancelled = true
      subscription[Symbol.dispose]()
    }
  }, [authenticatedApi])

  // Dispose share overseer on close / unmount.
  useEffect(() => {
    if (!shareTarget && shareOverseer) {
      shareOverseer.stub[Symbol.dispose]()
      setShareOverseer(null)
    }
  }, [shareTarget, shareOverseer])
  const shareOverseerRef = useRef(shareOverseer)
  shareOverseerRef.current = shareOverseer
  useEffect(() => () => { shareOverseerRef.current?.stub[Symbol.dispose]() }, [])

  const needle = search.trim().toLowerCase()
  const matchText = useCallback(
    (s: string | undefined) => !needle || (s || '').toLowerCase().includes(needle),
    [needle],
  )

  const { favorites, recent } = useMemo(() => {
    const favs: WorkspaceMetadataWithTimestamps[] = []
    const rest: WorkspaceMetadataWithTimestamps[] = []
    for (const g of gadgets) {
      if (!matchText(g.title)) continue
      if (g.pinned) favs.push(g)
      // RadiOS: chats are listed under Recent chats, not Recent workspaces.
      else if (isWorkspaceKind(g)) rest.push(g)
    }
    const byActive = (a: WorkspaceMetadataWithTimestamps, b: WorkspaceMetadataWithTimestamps) =>
      b.lastActive.getTime() - a.lastActive.getTime()
    favs.sort(byActive)
    rest.sort(byActive)
    return { favorites: favs, recent: rest }
  }, [gadgets, matchText])

  // --- Workspace actions ---------------------------------------------------

  const onTogglePin = useCallback(async (g: WorkspaceMetadataWithTimestamps) => {
    const newPinned = !g.pinned
    setGadgets((prev) => prev.map((x) => (x.id === g.id ? { ...x, pinned: newPinned } : x)))
    try {
      await authenticatedApi.setWorkspacePinned(g.id, newPinned)
    } catch (err) {
      console.error('Failed to toggle pin:', err)
      setGadgets((prev) => prev.map((x) => (x.id === g.id ? { ...x, pinned: g.pinned } : x)))
      toasts.add({ title: 'Failed to update favorite', variant: 'error' })
    }
  }, [authenticatedApi, toasts])

  const onRename = useCallback(async (g: WorkspaceMetadataWithTimestamps, newTitle: string) => {
    setGadgets((prev) => prev.map((x) => (x.id === g.id ? { ...x, title: newTitle } : x)))
    const overseer = authenticatedApi.openWorkspace(g.id)
    try {
      await overseer.setTitle(newTitle)
    } catch (err) {
      console.error('Failed to rename:', err)
      setGadgets((prev) => prev.map((x) => (x.id === g.id ? { ...x, title: g.title } : x)))
      toasts.add({ title: 'Failed to rename workspace', variant: 'error' })
    } finally {
      overseer[Symbol.dispose]()
    }
  }, [authenticatedApi, toasts])

  const onShare = useCallback(async (g: WorkspaceMetadataWithTimestamps) => {
    let overseer: RpcStub<Overseer> | null = null
    try {
      overseer = authenticatedApi.openWorkspace(g.id)
      const metadata = await overseer.getMetadata()
      setShareOverseer({ stub: overseer })
      setShareTarget({ ...g, ...metadata })
      overseer = null
    } catch (err) {
      overseer?.[Symbol.dispose]()
      console.error('Failed to open workspace for sharing:', err)
      toasts.add({ title: 'Failed to open share settings', variant: 'error' })
    }
  }, [authenticatedApi, toasts])

  const onSetKind = useCallback(async (g: WorkspaceMetadataWithTimestamps, kind: WorkspaceKind) => {
    setGadgets((prev) => prev.map((x) => (x.id === g.id ? { ...x, kind } : x)))
    try {
      await authenticatedApi.setWorkspaceKind(g.id, kind)
      toasts.add({
        title: kind === 'workspace' ? 'Moved to Workspaces' : 'Moved to Chats',
        variant: 'success',
      })
    } catch (err) {
      logRpcFailure('Failed to refile workspace:', err)
      setGadgets((prev) => prev.map((x) => (x.id === g.id ? { ...x, kind: g.kind } : x)))
      toasts.add({ title: 'Failed to move', variant: 'error' })
    }
  }, [authenticatedApi, toasts])

  const navigate = useNavigate()
  const onNewWorkspace = useCallback(async () => {
    const overseer = authenticatedApi.newWorkspace('workspace')
    try {
      const { id } = await overseer.getMetadata()
      navigate({ to: '/workspace/$id', params: { id } })
    } catch (err) {
      logRpcFailure('Failed to create workspace:', err)
      toasts.add({ title: 'Failed to create workspace', variant: 'error' })
    } finally {
      overseer[Symbol.dispose]()
    }
  }, [authenticatedApi, navigate, toasts])

  const onNotificationMuteChange = (g: WorkspaceMetadataWithTimestamps, mute: NotificationMute | undefined) =>
    setGadgets((prev) => prev.map((x) => (x.id === g.id ? { ...x, notificationMute: mute } : x)))

  const handleDeleteConfirm = useCallback(async () => {
    if (!deleteTarget) return
    setIsDeleting(true)
    try {
      if (deleteTarget.owner) {
        await authenticatedApi.dismissSharedWorkspace(deleteTarget.id)
      } else {
        const overseer = authenticatedApi.openWorkspace(deleteTarget.id) // pipelining
        try {
          await overseer.deleteSelf()
        } finally {
          overseer[Symbol.dispose]()
        }
      }
      setGadgets((prev) => prev.filter((x) => x.id !== deleteTarget.id))
      const noun = deleteTarget.kind === 'chat' ? 'Chat' : 'Workspace'
      toasts.add({
        title: deleteTarget.owner ? `${noun} removed` : `${noun} deleted`,
        variant: 'success',
      })
    } catch (err) {
      console.error('Failed to delete workspace:', err)
      toasts.add({ title: 'Failed to delete workspace', variant: 'error' })
    } finally {
      setIsDeleting(false)
      setDeleteTarget(null)
    }
  }, [authenticatedApi, deleteTarget, toasts])

  const value: WorkspacesContextValue = {
    search,
    setSearch,
    gadgets,
    gadgetsLoading,
    favorites,
    recent,
    onTogglePin,
    onRename,
    onShare,
    onNotificationMuteChange,
    onDelete: setDeleteTarget,
    onSetKind,
    onNewWorkspace,
  }

  return (
    <WorkspacesContext.Provider value={value}>
      {children}

      {/* Delete confirm */}
      <DeleteConfirmationDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}
        isDeleting={isDeleting}
        title={`${deleteTarget?.owner ? 'Remove' : 'Delete'} ${deleteTarget?.kind === 'chat' ? 'chat' : 'workspace'}`}
        description={
          deleteTarget?.owner
            ? `Remove "${deleteTarget?.title || 'Untitled workspace'}" from your list? You can still access it via its link.`
            : `Delete "${deleteTarget?.title || 'Untitled workspace'}"${deleteTarget?.kind === 'chat' ? ' and everything in it' : ''}? This cannot be undone.`
        }
        confirmLabel={deleteTarget?.owner ? 'Remove' : 'Delete'}
        confirmingLabel={deleteTarget?.owner ? 'Removing...' : 'Deleting...'}
        onConfirm={handleDeleteConfirm}
      />

      {/* Share modal */}
      {shareOverseer && shareTarget && (
        <ShareModal
          open
          onClose={() => setShareTarget(null)}
          overseer={shareOverseer.stub}
          metadata={shareTarget}
          target={{ kind: 'workspace' }}
          currentUser={currentUser}
          authenticatedApi={authenticatedApi}
        />
      )}
    </WorkspacesContext.Provider>
  )
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Tools (search). Lives in the rail's pinned-top area so it stays put while the lists below scroll.
 * Only renders in collapsed mode — see the note below.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function SidebarWorkspacesTools({ collapsed = false }: { collapsed?: boolean }) {
  // No "New workspace" button: Home *is* the new-workspace launcher, so it would be redundant.
  // Search lives as a magnifying-glass icon in the brand row when expanded; when collapsed the
  // brand-row buttons are hidden, so we surface a compact search icon here instead.
  if (!collapsed) return null

  return (
    <div className="flex flex-col items-center px-2">
      <button
        type="button"
        onClick={() => openCommandPalette()}
        aria-label="Search"
        title="Search (⌘K)"
        className="press flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle transition-colors hover:bg-kumo-tint hover:text-kumo-default"
      >
        <MagnifyingGlass size={15} />
      </button>
    </div>
  )
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Lists (Favorites / Recent workspaces). Lives in the rail's scrolling middle
 * region. In collapsed mode shows a compact avatar stack.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function SidebarWorkspacesLists({ collapsed = false }: { collapsed?: boolean }) {
  const {
    search,
    favorites,
    recent,
    gadgetsLoading,
    onTogglePin,
    onRename,
    onShare,
    onNotificationMuteChange,
    onDelete,
    onSetKind,
    onNewWorkspace,
  } = useWorkspacesContext()

  const [favOpen, setFavOpen] = useState(true)
  const [recentOpen, setRecentOpen] = useState(true)

  if (collapsed) {
    const compact = [...favorites, ...recent].slice(0, 8)
    return (
      <div className="sidebar-scroll flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-y-auto px-2">
        {compact.map((g) => (
          <SidebarGadgetRow
            key={g.id}
            gadget={g}
            collapsed
            onTogglePin={onTogglePin}
            onRename={onRename}
            onShare={onShare}
            onNotificationMuteChange={onNotificationMuteChange}
            onDelete={onDelete}
            onSetKind={onSetKind}
          />
        ))}
      </div>
    )
  }

  const recentShown = recent.slice(0, RECENT_INITIAL_LIMIT)
  const recentHidden = Math.max(0, recent.length - RECENT_INITIAL_LIMIT)

  return (
    // RadiOS: Favorites and Recent workspaces on top (scrolling if they outgrow half the rail), then
    // Recent chats filling the rest of the rail down to the utility strip, scrolling on its own.
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="sidebar-scroll flex max-h-[55%] shrink-0 flex-col overflow-y-auto pb-1">
        {/* Favorites */}
        <SidebarSection
          label="Favorites"
          count={favorites.length}
          open={favOpen}
          onToggle={() => setFavOpen((o) => !o)}
          icon={<Star size={12} weight="regular" className="text-kumo-inactive" />}
        >
          {favorites.length === 0 ? (
            <p className="px-2.5 py-1.5 text-[12px] leading-4 tracking-[-0.2px] text-kumo-inactive">
              Favorite a chat or workspace to keep it here.
            </p>
          ) : (
            <div className="flex flex-col">
              {favorites.map((g) => (
                <SidebarGadgetRow
                  key={g.id}
                  gadget={g}
                  onTogglePin={onTogglePin}
                  onRename={onRename}
                  onShare={onShare}
                  onNotificationMuteChange={onNotificationMuteChange}
                  onDelete={onDelete}
                  onSetKind={onSetKind}
                />
              ))}
            </div>
          )}
        </SidebarSection>

        {/* Recent workspaces — no count here; the "Show all (N)" link already carries it. */}
        <SidebarSection
          label="Recent workspaces"
          open={recentOpen}
          onToggle={() => setRecentOpen((o) => !o)}
          action={
            <button
              type="button"
              onClick={onNewWorkspace}
              aria-label="New workspace"
              title="New workspace"
              className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-kumo-inactive transition-colors hover:bg-kumo-tint hover:text-kumo-default"
            >
              <Plus size={11} weight="bold" />
            </button>
          }
        >
          {gadgetsLoading ? (
            <div className="flex flex-col gap-1 px-1">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-7 rounded-md bg-kumo-elevated animate-pulse" />
              ))}
            </div>
          ) : recent.length === 0 ? (
            <p className="px-2.5 py-1.5 text-[12px] leading-4 tracking-[-0.2px] text-kumo-inactive">
              {search ? 'No matches.' : 'No workspaces yet. Use + to make one, or Make workspace on a chat.'}
            </p>
          ) : (
            <>
              <div className="flex flex-col">
                {recentShown.map((g) => (
                  <SidebarGadgetRow
                    key={g.id}
                    gadget={g}
                    onTogglePin={onTogglePin}
                    onRename={onRename}
                    onShare={onShare}
                    onNotificationMuteChange={onNotificationMuteChange}
                    onDelete={onDelete}
                    onSetKind={onSetKind}
                  />
                ))}
              </div>
              <Link
                to="/workspaces"
                className="mt-0.5 flex h-7 items-center gap-1 rounded-md px-2.5 text-[12px] font-medium tracking-[-0.2px] text-kumo-subtle transition-colors hover:bg-kumo-tint hover:text-kumo-default"
              >
                {recentHidden > 0 ? `Show all (${recent.length})` : 'Show all'}
                <ArrowRight size={11} weight="bold" />
              </Link>
            </>
          )}
        </SidebarSection>
      </div>

      <SidebarRecentChats />
    </div>
  )
}

/**
 * RadiOS: the user's recent chats across all their workspaces, newest message first. Fills the rest
 * of the rail and scrolls on its own. A chat in a workspace is labeled with that workspace's title.
 */
function SidebarRecentChats() {
  const { gadgets, search, onTogglePin, onDelete, onSetKind } = useWorkspacesContext()
  const chats = useRecentChats()
  const [open, setOpen] = useState(true)
  const byId = useMemo(() => new Map(gadgets.map((g) => [g.id, g])), [gadgets])
  const needle = search.trim().toLowerCase()
  const shown = (chats ?? []).filter((chat) =>
    !needle || chat.chatTitle.toLowerCase().includes(needle) ||
    (byId.get(chat.workspaceId)?.title ?? '').toLowerCase().includes(needle))

  return (
    <div className="mt-3 flex min-h-0 flex-1 flex-col px-2">
      <SectionHeader label="Recent chats" open={open} onToggle={() => setOpen((o) => !o)} />
      {open && (
        <div className="sidebar-scroll mt-0.5 min-h-0 flex-1 overflow-y-auto pb-3">
          {chats === undefined ? (
            <div className="flex flex-col gap-1 px-1">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-7 rounded-md bg-kumo-elevated animate-pulse" />
              ))}
            </div>
          ) : shown.length === 0 ? (
            <p className="px-2.5 py-1.5 text-[12px] leading-4 tracking-[-0.2px] text-kumo-inactive">
              {needle ? 'No matches.' : 'No chats yet. Start one from Home.'}
            </p>
          ) : (
            <>
              <div className="flex flex-col">
                {shown.map((chat) => (
                  <SidebarChatRow
                    key={`${chat.workspaceId}:${chat.chatId}`}
                    chat={chat}
                    workspace={byId.get(chat.workspaceId)}
                    onTogglePin={onTogglePin}
                    onDelete={onDelete}
                    onSetKind={onSetKind}
                  />
                ))}
              </div>
              <Link
                to="/chats"
                className="mt-0.5 flex h-7 items-center gap-1 rounded-md px-2.5 text-[12px] font-medium tracking-[-0.2px] text-kumo-subtle transition-colors hover:bg-kumo-tint hover:text-kumo-default"
              >
                All chats
                <ArrowRight size={11} weight="bold" />
              </Link>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// A collapsible group header used by SidebarWorkspacesLists, with an optional trailing action.
function SectionHeader({
  label,
  count,
  icon,
  open,
  onToggle,
  action,
}: {
  label: string
  count?: number
  icon?: ReactNode
  open: boolean
  onToggle: () => void
  action?: ReactNode
}) {
  return (
    <div className="flex h-6 items-center">
      <button
        type="button"
        onClick={onToggle}
        className="flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-1 px-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-kumo-inactive transition-colors hover:text-kumo-subtle"
      >
        <CaretDown
          size={10}
          weight="bold"
          className={['transition-transform', open ? '' : '-rotate-90'].join(' ')}
        />
        {icon}
        <span>{label}</span>
        {count !== undefined && <span className="ml-1 text-kumo-inactive">{count}</span>}
      </button>
      {action && <span className="mr-1 shrink-0">{action}</span>}
    </div>
  )
}

function SidebarSection({
  label,
  count,
  icon,
  open,
  onToggle,
  action,
  children,
}: {
  label: string
  count?: number
  icon?: ReactNode
  open: boolean
  onToggle: () => void
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="mt-3 flex flex-col px-2">
      <SectionHeader label={label} count={count} icon={icon} open={open} onToggle={onToggle} action={action} />
      {open && <div className="mt-0.5">{children}</div>}
    </div>
  )
}
