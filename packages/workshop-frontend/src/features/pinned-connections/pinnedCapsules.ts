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
