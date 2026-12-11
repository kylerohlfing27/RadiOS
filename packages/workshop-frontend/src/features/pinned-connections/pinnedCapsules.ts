import type { RpcPromise, RpcStub } from 'capnweb'
import type { CapsuleSpecifier, GatekeeperClient, Overseer, PinnedConnection } from '@gadgets/workshop-shared/api'

/** A connection created for a pin, ready to be placed in a message as a capsule. */
export type PinnedCapsule = Omit<CapsuleSpecifier, 'position' | 'length' | 'bindingName'>

/**
 * Appends `pinned` to the end of a message as capsules, on a line of their own after any text,
 * numbered after the message's own capsules, which keep their positions.
 */
export const appendPinnedCapsules = (
  message: string,
  capsules: CapsuleSpecifier[],
  pinned: PinnedCapsule[],
): { message: string; capsules: CapsuleSpecifier[] } => {
  if (pinned.length === 0) return { message, capsules }
  let text = message.length > 0 ? `${message}\n\n` : ''
  const added = pinned.map((capsule, index) => {
    if (index > 0) text += ' '
    const placeholder = `[${capsules.length + index}]`
    const specifier: CapsuleSpecifier = { ...capsule, position: text.length, length: placeholder.length }
    text += placeholder
    return specifier
  })
  return { message: text, capsules: [...capsules, ...added] }
}

/**
 * Creates a connection in the workspace for each pin, as attaching it by hand would. A pin that
 * can no longer connect (its account was disconnected, or an admin turned the resource off) is
 * reported in `failed` rather than failing the rest.
 */
export const createPinnedCapsules = async (
  overseer: RpcStub<Overseer>,
  pins: PinnedConnection[],
): Promise<{ attached: PinnedCapsule[]; failed: PinnedConnection[] }> => {
  const results = await Promise.allSettled(pins.map(async (pin): Promise<PinnedCapsule> => {
    // Typed nullable, but never null: the overseer throws instead.
    const created = overseer.newGatekeeper(pin.accountId, pin.resourceUrl) as RpcPromise<GatekeeperClient<any>>
    const [gatekeeper, gatekeeperId, description] = await Promise.all([created, created.getId(), created.describe()])
    gatekeeper[Symbol.dispose]()
    return { gatekeeperId, description, vendorId: pin.vendorId }
  }))
  const attached: PinnedCapsule[] = []
  const failed: PinnedConnection[] = []
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') attached.push(result.value)
    else failed.push(pins[index])
  })
  return { attached, failed }
}

/**
 * RadiOS: extra names for a vendor's platform, by vendor id: products people name instead of the
 * company. A vendor is always named by its own display name (VendorDescription.displayName, minus
 * any parenthetical such as "(read-only)") and by its id, so a connector added later needs nothing
 * here. Generic words ("email", "deals") don't count: a pin attaches only when its platform is named.
 */
const PLATFORM_ALIASES: Record<string, string[]> = {
  microsoft: ['microsoft', 'microsoft 365', 'm365', 'office 365', 'o365', 'outlook', 'sharepoint', 'onedrive'],
  google: ['google', 'gmail', 'google drive', 'google docs', 'google sheets', 'google calendar'],
  pagerduty: ['pager duty'],
  zoominfo: ['zoom info'],
  // "linear" alone is an ordinary word (see ID_IS_A_WORD).
  linear: ['linear app', 'linear issue', 'linear issues', 'linear ticket', 'linear tickets'],
}

// Vendor ids that are ordinary words, so naming the vendor takes its display name or an alias.
const ID_IS_A_WORD = new Set(['linear', 'email'])

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The names that count as naming `pin`'s platform, lowercased: its vendor's display name, its
 * vendor id, the aliases above, and for an MCP connection its pin's title.
 */
export const platformNamesFor = (
  pin: Pick<PinnedConnection, 'vendorId' | 'title'>,
  displayName?: string,
): string[] => {
  const names = [...(PLATFORM_ALIASES[pin.vendorId] ?? [])]
  const shown = displayName?.replace(/\s*\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()
  // A vendor whose name is an ordinary word is named only by its aliases.
  if (shown && !(ID_IS_A_WORD.has(pin.vendorId) && shown.toLowerCase() === pin.vendorId)) names.push(shown)
  if (!ID_IS_A_WORD.has(pin.vendorId)) names.push(pin.vendorId)
  if ((pin.vendorId === 'mcp' || pin.vendorId === 'mcpportal') && pin.title.trim()) names.push(pin.title.trim())
  return [...new Set(names.map((name) => name.toLowerCase()))]
}

/**
 * RadiOS: the pins whose platform `message` names, as a whole word or phrase, ignoring case.
 * `displayNames` maps vendor id to the vendor's display name. A new chat attaches only these, so a
 * message that names no platform starts with no connection at all.
 */
export const pinsMentionedIn = <P extends Pick<PinnedConnection, 'vendorId' | 'title'>>(
  message: string,
  pins: P[],
  displayNames: ReadonlyMap<string, string> = new Map(),
): P[] =>
  pins.filter((pin) => platformNamesFor(pin, displayNames.get(pin.vendorId)).some((name) =>
    new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(name)}($|[^\\p{L}\\p{N}])`, 'iu').test(message)))
