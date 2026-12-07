// @vitest-environment jsdom
/* eslint-disable react/react-in-jsx-scope */

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { AccountChooser, type AccountOption } from './AccountChooser'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let container: HTMLDivElement | undefined

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
})

// A HubSpot account, on a deployment that allows one when `singleAccount`.
function hubspot(credentialsValid: boolean, singleAccount: boolean): AccountOption {
  return {
    id: 1,
    description: { displayName: 'me@example.com', avatar: { url: 'https://example.com/avatar' } },
    vendorId: 'hubspot',
    vendorDescription: { displayName: 'HubSpot', url: 'https://hubspot.com', ...(singleAccount && { singleAccount }) },
    supportedResources: [],
    credentialsValid,
  }
}

// The chooser's text once rendered with `accounts`.
function rendered(accounts: AccountOption[]): string {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(
    <AccountChooser
      accounts={accounts}
      selectedAccountId={1}
      vendorId="hubspot"
      vendorName="HubSpot"
      connecting={false}
      reconnectingAccountId={null}
      onSelect={() => {}}
      onConnect={() => {}}
      onReconnect={() => {}}
    />,
  ))
  return container.textContent ?? ''
}

describe('AccountChooser', () => {
  it('offers no second account of a single-account vendor while one is connected', () => {
    expect(rendered([hubspot(true, true)])).not.toContain('Use another HubSpot account')
  })

  it('offers reconnecting, and another account, once that account has expired', () => {
    const text = rendered([hubspot(false, true)])
    expect(text).toContain('Reconnect')
    expect(text).toContain('Use another HubSpot account')
  })

  it('offers another account of any other vendor', () => {
    expect(rendered([hubspot(true, false)])).toContain('Use another HubSpot account')
  })

  it('offers to connect when there is no account', () => {
    expect(rendered([])).toContain('Connect HubSpot')
  })
})
