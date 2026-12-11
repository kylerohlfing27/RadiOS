import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Plus } from '@phosphor-icons/react'
import { useKumoToastManager } from '@cloudflare/kumo'
import GadgetList from '../components/GadgetList'
import { useAuthenticatedApi } from '../AuthContext'
import { logRpcFailure } from '../rpcErrors'
import { useDocumentTitle } from '../useDocumentTitle'

/**
 * Full workspace listing. The sidebar surfaces Favorites + a handful of Recent workspaces; this is
 * the "see them all" destination linked from the rail.
 */
export const Route = createFileRoute('/workspaces')({
  component: WorkspacesPage,
})

function WorkspacesPage() {
  useDocumentTitle('Workspaces')
  const { authenticatedApi } = useAuthenticatedApi()
  const navigate = useNavigate()
  const toasts = useKumoToastManager()

  // RadiOS: make an empty workspace (filed as a workspace, not a chat) and open it.
  const createWorkspace = async () => {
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
  }
  return (
    <div className="mx-auto flex h-full w-full max-w-4xl flex-col px-3 sm:px-10">
      <header className="flex flex-col items-stretch gap-4 px-3 pb-3 pt-6 sm:flex-row sm:items-end sm:justify-between sm:pt-10">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-kumo-default">Workspaces</h1>
          <p className="mt-1 text-[13px] leading-[18px] tracking-[-0.25px] text-kumo-subtle">
            Each workspace is an isolated environment with its own conversations, gatekeepers, and outputs. Chats started from Home are under Chats until you make them a workspace.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void createWorkspace()}
          className="press inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-accent-200 px-3.5 text-[14px] font-medium text-black transition-colors hover:bg-accent-200/85 sm:h-9 sm:text-[13px]"
        >
          <Plus size={14} weight="bold" />
          Create workspace
        </button>
      </header>
      <div className="min-h-0 flex-1">
        <GadgetList showHeader={false} kind="workspace" />
      </div>
    </div>
  )
}
