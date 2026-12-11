import { useEffect, useId, useRef, useState } from 'react'
import { Badge, Button, Input, Loader, Table } from '@cloudflare/kumo'
import { ArrowsClockwise, CaretLeft, CaretRight } from '@phosphor-icons/react'
import type { RpcStub } from 'capnweb'
import type { AdminApi, AdminUserPage, AdminUserRecord } from '@gadgets/workshop-shared/api'
import { logRpcFailure } from '../../rpcErrors'
import { formatFullTimestamp } from '../../utils/formatTimestamp'

/** How many users one page of the Users tab shows. */
export const USERS_PAGE_SIZE = 50

/** How long typing must pause before the search is sent, in milliseconds. */
export const USER_SEARCH_DELAY_MS = 300

const CARD = 'bg-kumo-elevated border border-kumo-line rounded-xl p-6'

// The answer to one load, for the request it answered (see `request` below).
type Answer = { request: string } & ({ page: AdminUserPage } | { failed: true })

const When = ({ date, never }: { date: Date | undefined; never: string }) => date === undefined
  ? <span className="text-kumo-subtle">{never}</span>
  : <time dateTime={date.toISOString()}>{formatFullTimestamp(date)}</time>

const UserRow = ({ user, shaded, onShowActivity }: {
  user: AdminUserRecord
  shaded: boolean
  onShowActivity?: (userId: string) => void
}) => (
  <Table.Row className={shaded ? 'bg-kumo-elevated' : undefined}>
    <Table.Cell className="max-w-0">
      <span className="block truncate font-medium text-kumo-default" title={user.name}>{user.name}</span>
      {user.name !== user.id && (
        <span className="block truncate text-sm text-kumo-subtle" title={user.id}>{user.id}</span>
      )}
    </Table.Cell>
    <Table.Cell>{user.isAdmin ? <Badge variant="neutral">Admin</Badge> : null}</Table.Cell>
    <Table.Cell className="whitespace-nowrap"><When date={user.created} never="Not recorded" /></Table.Cell>
    <Table.Cell className="whitespace-nowrap"><When date={user.lastLogin} never="Not recorded" /></Table.Cell>
    {onShowActivity && (
      <Table.Cell className="text-right">
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Show admin activity about ${user.name}`}
          onClick={() => onShowActivity(user.id)}
        >
          Activity
        </Button>
      </Table.Cell>
    )}
  </Table.Row>
)

/**
 * The admin Users tab: every account in the deployment's user directory, a page at a time in id
 * order, searchable by id or display name. Listing is an unrecorded read, like the directory
 * itself (see docs/admin-access.md). Pages are reached through each page's cursor, and earlier ones
 * by going back through the cursors used.
 */
export const AdminUsersPanel = ({ admin, onShowActivity }: {
  admin: RpcStub<AdminApi>
  /** Opens the Audit tab filtered to records about this user; absent when there is no Audit tab. */
  onShowActivity?: (userId: string) => void
}) => {
  const heading = useId()
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  // Typing settles before a search is sent, so each keystroke is not a load of its own.
  useEffect(() => {
    const next = draft.trim()
    if (next === query) return
    const timer = setTimeout(() => setQuery(next), USER_SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [draft, query])

  // The cursors of the pages turned to under the current query, latest page last. Forgotten as
  // soon as the query changes, during that render, so a new search starts from its first page.
  const [turned, setTurned] = useState<{ query: string; cursors: string[] }>({ query, cursors: [] })
  if (turned.query !== query) setTurned({ query, cursors: [] })
  const cursors = turned.query === query ? turned.cursors : []
  const cursor = cursors.at(-1)
  const [reloads, setReloads] = useState(0)
  const [answer, setAnswer] = useState<Answer | null>(null)
  // Everything a load depends on, so that an answer to an earlier one is told apart.
  const request = JSON.stringify([query, cursor ?? null, reloads])

  useEffect(() => {
    let current = true
    admin.listUsers({ query: query || undefined, cursor, limit: USERS_PAGE_SIZE }).then(
      (page) => { if (current) setAnswer({ request, page }) },
      (err: unknown) => {
        if (!current) return
        logRpcFailure('Failed to load the user directory:', err)
        setAnswer({ request, failed: true })
      },
    )
    return () => { current = false }
  }, [admin, query, cursor, request])

  // A page stays shown, dimmed, until the load that replaces it answers.
  const page = answer !== null && 'page' in answer ? answer.page : null
  const busy = answer?.request !== request
  const failed = answer !== null && 'failed' in answer && !busy
  const nextCursor = page?.nextCursor
  const pageNumber = cursors.length + 1
  const reload = () => setReloads((n) => n + 1)

  // A page button is disabled on the first or the last page, and a browser drops the focus of a
  // control that becomes disabled without giving it back. So once a turn lands there, focus moves
  // to the other page button, unless it has gone elsewhere since.
  const previousButton = useRef<HTMLButtonElement>(null)
  const nextButton = useRef<HTMLButtonElement>(null)
  const turning = useRef(false)
  const turnTo = (next: string[]) => {
    turning.current = true
    setTurned({ query, cursors: next })
  }
  useEffect(() => {
    if (!turning.current || busy) return
    turning.current = false
    const focused = document.activeElement
    if (focused !== document.body && !(focused instanceof HTMLButtonElement && focused.disabled)) return
    const enabled = [previousButton.current, nextButton.current].find((button) => button && !button.disabled)
    enabled?.focus()
  }, [busy, pageNumber])

  return (
    <section className={`${CARD} space-y-4`} aria-labelledby={heading}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h2 id={heading} className="text-lg font-semibold text-kumo-strong">Users</h2>
          <p className="text-sm text-kumo-subtle mt-0.5">
            Every account that has signed in since the deployment began keeping its user directory.
            Admins are the users named in the deployment&rsquo;s ADMINS variable.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={ArrowsClockwise}
          loading={busy && page !== null}
          disabled={busy}
          onClick={reload}
        >
          Refresh
        </Button>
      </div>

      <div className="max-w-md">
        <Input
          aria-label="Search users"
          placeholder="Search by name or email"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      </div>

      {page === null && !failed && (
        <div className="flex justify-center py-12">
          <Loader size="lg" />
        </div>
      )}
      {failed && (
        <div className="py-8 text-center">
          <p role="alert" className="text-sm text-kumo-danger">Couldn’t load the users.</p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={reload}>Retry</Button>
        </div>
      )}
      {page !== null && !failed && (
        <>
          <div className={`overflow-x-auto${busy ? ' opacity-60' : ''}`} aria-busy={busy}>
            <Table layout="fixed" style={{ minWidth: 640 }}>
              <colgroup>
                <col />
                <col style={{ width: 96 }} />
                <col style={{ width: 170 }} />
                <col style={{ width: 170 }} />
                {onShowActivity && <col style={{ width: 104 }} />}
              </colgroup>
              <Table.Header>
                <Table.Row>
                  <Table.Head>User</Table.Head>
                  <Table.Head>Role</Table.Head>
                  <Table.Head>Created</Table.Head>
                  <Table.Head>Last sign-in</Table.Head>
                  {onShowActivity && <Table.Head><span className="sr-only">Admin activity</span></Table.Head>}
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {page.users.length === 0
                  ? (
                    <Table.Row>
                      <Table.Cell colSpan={onShowActivity ? 5 : 4} className="py-8 text-center text-kumo-subtle">
                        {pageNumber > 1
                          ? 'No more users.'
                          : query !== ''
                            ? 'No users match this search.'
                            : 'No users are recorded yet.'}
                      </Table.Cell>
                    </Table.Row>
                  )
                  : page.users.map((user, index) => (
                    <UserRow key={user.id} user={user} shaded={index % 2 === 1} onShowActivity={onShowActivity} />
                  ))}
              </Table.Body>
            </Table>
          </div>
          {(pageNumber > 1 || nextCursor !== undefined) && (
            <nav className="flex items-center justify-between gap-4" aria-label="User pages">
              <Button
                ref={previousButton}
                variant="secondary"
                size="sm"
                icon={CaretLeft}
                disabled={pageNumber === 1}
                onClick={() => { if (!busy) turnTo(cursors.slice(0, -1)) }}
              >
                Previous
              </Button>
              <span className="text-sm text-kumo-subtle" aria-live="polite">Page {pageNumber}</span>
              <Button
                ref={nextButton}
                variant="secondary"
                size="sm"
                disabled={nextCursor === undefined}
                onClick={() => { if (!busy && nextCursor !== undefined) turnTo([...cursors, nextCursor]) }}
              >
                Next
                <CaretRight aria-hidden="true" />
              </Button>
            </nav>
          )}
        </>
      )}
    </section>
  )
}
