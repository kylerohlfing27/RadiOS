// @vitest-environment jsdom
/* eslint-disable react/react-in-jsx-scope */

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BinaryFileView } from './BinaryFileView'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let container: HTMLDivElement | undefined
afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
})

const stream = () => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.close() } })

function render(filename: string) {
  const readBlob = vi.fn<(oid: string) => Promise<ReadableStream<Uint8Array>>>(async () => stream())
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(
    <BinaryFileView filename={filename} blob={{ oid: 'abc', byteLength: 39_000 } as never} readBlob={readBlob} />,
  ))
  return { readBlob, text: () => container!.textContent ?? '' }
}

describe('BinaryFileView', () => {
  it('reads a Word document to preview it, rather than only offering a download', async () => {
    const { readBlob, text } = render('How Radius Documents Are Built.docx')
    expect(text()).not.toContain('Binary file')
    expect(readBlob).toHaveBeenCalledWith('abc')
    await act(async () => { await Promise.resolve() })
  })

  it('still offers only a download for a binary it cannot preview', () => {
    const { readBlob, text } = render('archive.zip')
    expect(text()).toContain('Binary file')
    expect(readBlob).not.toHaveBeenCalled()
  })
})
