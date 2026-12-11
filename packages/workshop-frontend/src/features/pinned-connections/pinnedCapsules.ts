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
 * RadiOS: the names that count as naming a vendor's platform in a message, by vendor id. A vendor
 * not listed here is named by its id (e.g. "slack"), and an MCP connection also by its pin's title.
 * Generic words ("email", "deals") don't count: a pin attaches only when its platform is named.
 */
const PLATFORM_NAMES: Record<string, string[]> = {
  hubspot: ['hubspot'],
  microsoft: ['microsoft', 'microsoft 365', 'm365', 'office 365', 'o365', 'outlook', 'sharepoint', 'onedrive'],
  google: ['google', 'gmail', 'google drive', 'google docs', 'google sheets', 'google calendar'],
  github: ['github'],
  gitlab: ['gitlab'],
  slack: ['slack'],
  notion: ['notion'],
  confluence: ['confluence'],
  // "linear" alone is an ordinary word.
  linear: ['linear app', 'linear issue', 'linear issues', 'linear ticket', 'linear tickets'],
  pagerduty: ['pagerduty', 'pager duty'],
  zoominfo: ['zoominfo', 'zoom info'],
  cloudflare: ['cloudflare'],
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The names that count as naming `pin`'s platform (see PLATFORM_NAMES), lowercased. */
export const platformNamesFor = (pin: Pick<PinnedConnection, 'vendorId' | 'title'>): string[] => {
  const names = PLATFORM_NAMES[pin.vendorId] ?? [pin.vendorId]
  const byTitle = pin.vendorId === 'mcp' || pin.vendorId === 'mcpportal'
  return byTitle && pin.title.trim() ? [...names, pin.title.trim()].map((name) => name.toLowerCase()) : names
}

/**
 * RadiOS: the pins whose platform `message` names, as a whole word or phrase, ignoring case. A new
 * chat attaches only these, so a message that names no platform starts with no connection at all.
 */
export const pinsMentionedIn = <P extends Pick<PinnedConnection, 'vendorId' | 'title'>>(message: string, pins: P[]): P[] =>
  pins.filter((pin) => platformNamesFor(pin).some((name) =>
    new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(name)}($|[^\\p{L}\\p{N}])`, 'iu').test(message)))
