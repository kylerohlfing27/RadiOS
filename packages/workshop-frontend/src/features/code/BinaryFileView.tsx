import { Suspense, useEffect, useState } from 'react'
import { Loader } from '@cloudflare/kumo'
import type { BytesRef } from '@gadgets/workshop-shared/code-change'
import { WorkshopButton } from '../../components/WorkshopControls'
import { formatAttachmentSize } from '../chat/attachmentFormatting'
import { ATTACHMENT_PREVIEWERS } from '../chat/attachments/attachmentPreviewers'
import { AttachmentPreviewBoundary } from '../chat/attachments/AttachmentPreviewBoundary'
import { MAX_PREVIEW_BYTES, previewFormat, type PreviewFormat } from '../chat/attachments/previewFormat'

// RadiOS: binary files drawn with the chat attachments' previewers, by file extension: Word,
// PowerPoint and Excel (Open XML) and PDF. Images keep their own view below.
const OFFICE_FORMATS = new Set<PreviewFormat>(['document', 'slides', 'workbook', 'pdf'])
const OFFICE_MIME: Partial<Record<PreviewFormat, string>> = {
  document: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  slides: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  workbook: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
}

// Image types an <img> renders, by file extension. SVG is left out: a valid SVG is text, so it
// opens in the editor. A Map, because a file may be named for an Object.prototype member.
const IMAGE_TYPES = new Map([
  ['avif', 'image/avif'], ['bmp', 'image/bmp'], ['gif', 'image/gif'], ['ico', 'image/x-icon'],
  ['jpeg', 'image/jpeg'], ['jpg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp'],
])

type BinaryFileViewProps = {
  filename: string
  blob: BytesRef
  readBlob: (oid: string) => Promise<ReadableStream<Uint8Array>>
}

/**
 * A file that is not text: a preview of a Word, PowerPoint, Excel or PDF file, the image itself for
 * an image type, else a note to download it.
 */
export const BinaryFileView = (props: BinaryFileViewProps) => {
  const format = previewFormat('', props.filename)
  if (format && OFFICE_FORMATS.has(format) && props.blob.byteLength <= MAX_PREVIEW_BYTES) {
    return <OfficeFileView {...props} format={format} />
  }
  return <ImageOrDownloadView {...props} />
}

// A message in place of a file's preview.
const note = (message: string) => (
  <div className="flex h-full items-center justify-center bg-kumo-base px-6 text-center text-sm text-kumo-subtle">
    {message}
  </div>
)

// A Word, PowerPoint, Excel or PDF file, read whole and drawn by its attachment previewer.
const OfficeFileView = ({ filename, blob, readBlob, format }: BinaryFileViewProps & { format: PreviewFormat }) => {
  const [loaded, setLoaded] = useState<{ oid: string, bytes: Uint8Array | null }>()

  useEffect(() => {
    let stale = false
    readBlob(blob.oid)
      .then(stream => new Response(stream).arrayBuffer())
      .then(buffer => { if (!stale) setLoaded({ oid: blob.oid, bytes: new Uint8Array(buffer) }) },
        () => { if (!stale) setLoaded({ oid: blob.oid, bytes: null }) })
    return () => { stale = true }
  }, [blob.oid, readBlob])

  const current = loaded?.oid === blob.oid ? loaded : undefined
  if (current === undefined) {
    return (
      <div className="grid h-full place-items-center bg-kumo-base" role="status" aria-label="Loading preview">
        <Loader size="base" />
      </div>
    )
  }
  if (current.bytes === null) return note("This file couldn't be read. Download it to open it.")
  const Previewer = ATTACHMENT_PREVIEWERS[format]
  return (
    <div className="h-full min-h-0 overflow-auto bg-kumo-elevated">
      <AttachmentPreviewBoundary key={blob.oid} fallback={(message) => note(`${message} Download it to open it.`)}>
        <Suspense
          fallback={(
            <div className="grid h-full place-items-center" role="status" aria-label="Loading preview">
              <Loader size="base" />
            </div>
          )}
        >
          <Previewer bytes={current.bytes} name={filename} mimeType={OFFICE_MIME[format] ?? ''} />
        </Suspense>
      </AttachmentPreviewBoundary>
    </div>
  )
}

/** A file that is not text and not an Office file: the image itself for an image type, else a note. */
const ImageOrDownloadView = ({ filename, blob, readBlob }: BinaryFileViewProps) => {
  const imageType = IMAGE_TYPES.get(filename.slice(filename.lastIndexOf('.') + 1).toLowerCase())
  // The loaded image's object URL, null when its read failed.
  const [image, setImage] = useState<{ oid: string, url: string | null }>()
  const [retryToken, setRetryToken] = useState(0)

  useEffect(() => {
    if (imageType === undefined) return
    let stale = false
    readBlob(blob.oid)
      .then(stream => new Response(stream, { headers: { 'Content-Type': imageType } }).blob())
      .then(data => {
        if (!stale) setImage({ oid: blob.oid, url: URL.createObjectURL(data) })
      }, () => {
        if (!stale) setImage({ oid: blob.oid, url: null })
      })
    return () => { stale = true }
  }, [blob.oid, imageType, readBlob, retryToken])

  // An object URL lives exactly as long as the state that renders it.
  const imageUrl = image?.url
  useEffect(() => () => {
    if (imageUrl) URL.revokeObjectURL(imageUrl)
  }, [imageUrl])

  if (imageType === undefined) {
    return (
      <div className="flex h-full items-center justify-center bg-kumo-base px-6 text-center text-sm text-kumo-subtle">
        Binary file ({formatAttachmentSize(blob.byteLength)}). Download it to open it.
      </div>
    )
  }
  const loaded = image?.oid === blob.oid ? image : undefined
  if (loaded === undefined) {
    return (
      <div className="flex h-full items-center justify-center bg-kumo-base text-kumo-subtle">
        Loading image...
      </div>
    )
  }
  if (loaded.url === null) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-kumo-base px-6 text-center">
        <p className="m-0 text-sm text-kumo-danger">Failed to load this image.</p>
        <WorkshopButton
          tone="secondary"
          className="!h-8"
          onClick={() => {
            setImage(undefined)
            setRetryToken(token => token + 1)
          }}
        >
          Try again
        </WorkshopButton>
      </div>
    )
  }
  return (
    <div className="h-full bg-kumo-base p-4">
      <img src={loaded.url} alt={filename} className="h-full w-full object-contain" />
    </div>
  )
}
