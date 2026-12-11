// RadiOS: the order a user dragged a workspace's tabs into, kept in their browser per workspace.
// A tab not in the saved order (opened since) goes after those that are, in the order it came.

const storageKey = (workspaceId: string) => `radios:workspace-tab-order:${workspaceId}`

/** A tab's identity: a workpiece id. */
export type TabId = string | number

/** The saved tab order for a workspace, as workpiece ids; empty when none is saved. */
export function loadTabOrder(workspaceId: string): TabId[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey(workspaceId)) ?? '[]')
    return Array.isArray(stored)
      ? stored.filter((id): id is TabId => typeof id === 'string' || typeof id === 'number')
      : []
  } catch {
    return []
  }
}

/** Saves a workspace's tab order. Best effort: a browser that keeps no storage keeps no order. */
export function saveTabOrder(workspaceId: string, order: TabId[]): void {
  try {
    window.localStorage.setItem(storageKey(workspaceId), JSON.stringify(order))
  } catch {
    // private mode / sandboxed iframes
  }
}

/** `items` in the saved `order`, with any it doesn't name after, in their own order. */
export function applyTabOrder<T extends { id: TabId }>(items: T[], order: TabId[]): T[] {
  const rank = new Map<TabId, number>(order.map((id, index) => [id, index]))
  return items
    .map((item, index) => ({ item, index }))
    .toSorted((a, b) =>
      (rank.get(a.item.id) ?? order.length + a.index) - (rank.get(b.item.id) ?? order.length + b.index))
    .map(({ item }) => item)
}

/**
 * The ids of `shown` (already in display order) with `moved` placed before or after `target`.
 * Unchanged when either is not shown or they are the same tab.
 */
export function moveTab<Id extends TabId>(shown: Id[], moved: Id, target: Id, after: boolean): Id[] {
  if (moved === target || !shown.includes(moved) || !shown.includes(target)) return shown
  const rest = shown.filter((id) => id !== moved)
  const at = rest.indexOf(target) + (after ? 1 : 0)
  return [...rest.slice(0, at), moved, ...rest.slice(at)]
}
