import { useEffect, useState } from 'react'
import { useKumoToastManager } from '@cloudflare/kumo'
import type { AuthenticatedApi, PinnedConnection } from '@gadgets/workshop-shared/api'
import type { RpcStub } from 'capnweb'
import { WorkshopButton } from '../../components/WorkshopControls'
import { logRpcFailure } from '../../rpcErrors'

/** What the section shows of the account a pin belongs to. */
export type PinnedConnectionAccount = {
  id: number
  vendorName: string
  logoUrl?: string
  displayName?: string
}

type PinnedConnectionsSectionProps = {
  authenticatedApi: RpcStub<AuthenticatedApi>
  /** The user's connected accounts, to name and badge each pin. */
  accounts: PinnedConnectionAccount[]
  /** Renders the section's heading, so it matches the page's other sections. */
  renderHeading: (count: number) => React.ReactNode
}

/**
 * The connections the user pinned to new chats, with a way to unpin each. A pin attaches to a chat
 * started from Home whose first message names its platform (see pinsMentionedIn). Pins are made
 * from the connection dialog's "Attach to new chats that mention it"; this only lists and removes them.
 */
export const PinnedConnectionsSection = ({ authenticatedApi, accounts, renderHeading }: PinnedConnectionsSectionProps) => {
  const toasts = useKumoToastManager()
  const [pins, setPins] = useState<PinnedConnection[]>([])
  const [unpinning, setUnpinning] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    authenticatedApi.listPinnedConnections()
      .then((listed) => { if (!cancelled) setPins(listed) })
      .catch((err) => logRpcFailure('Failed to list pinned connections:', err))
    return () => { cancelled = true }
  }, [authenticatedApi])

  const unpin = async (pin: PinnedConnection) => {
    setUnpinning(pin.id)
    try {
      await authenticatedApi.unpinConnection(pin.id)
      setPins((current) => current.filter(({ id }) => id !== pin.id))
    } catch (err) {
      logRpcFailure('Failed to unpin connection:', err)
      toasts.add({ title: `Couldn't unpin ${pin.title}`, variant: 'error' })
    } finally {
      setUnpinning(null)
    }
  }

  if (pins.length === 0) return null

  return (
    <section className="mb-10">
      {renderHeading(pins.length)}
      <p className="mb-3 text-[13px] leading-[18px] text-kumo-subtle">
        Attached to every chat you start from Home. Unpinning doesn't remove them from chats that already have them.
      </p>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {pins.map((pin) => {
          const account = accounts.find(({ id }) => id === pin.accountId)
          return (
            <li key={pin.id} className="flex items-center gap-3 rounded-2xl border border-kumo-line bg-kumo-base px-4 py-3">
              {account?.logoUrl
                ? <img src={account.logoUrl} alt="" className="h-6 w-6 shrink-0 object-contain" />
                : null}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-medium text-kumo-default">{pin.title}</div>
                <div className="truncate text-[12px] text-kumo-subtle">
                  {[account?.vendorName, account?.displayName].filter(Boolean).join(' · ')}
                </div>
              </div>
              <WorkshopButton onClick={() => void unpin(pin)} disabled={unpinning === pin.id}>
                {unpinning === pin.id ? 'Unpinning...' : 'Unpin'}
              </WorkshopButton>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
