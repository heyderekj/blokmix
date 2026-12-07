import { useRef, useState } from 'react'
import { ImagePlus, X } from 'lucide-react'
import { addImage, type Asset } from '@/lib/assets'
import { START_PHOTO_LIMIT } from '@/lib/startFromText'
import { PRESS, QUIET } from './parts'

export function StartPhotos({ photos, onPhotos, busy, onBusy }: {
  photos: Asset[]
  onPhotos: (photos: Asset[]) => void
  busy: boolean
  onBusy: (busy: boolean) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const pick = async (files: File[]) => {
    if (!files.length || busy) return
    if (photos.length + files.length > START_PHOTO_LIMIT) {
      setError(`Choose up to ${START_PHOTO_LIMIT - photos.length} more photos for your first page.`)
      return
    }
    onBusy(true)
    setError('')
    try {
      const read = await Promise.allSettled(files.map((file) => addImage(file, file.name, { localOnly: true })))
      const added = read.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
      onPhotos([...photos, ...added])
      const unreadable = files.filter((_, i) => read[i].status === 'rejected').map((file) => file.name)
      if (unreadable.length) setError(`Couldn’t open ${unreadable.join(', ')}. Try a JPG, PNG, or WebP.`)
    } finally {
      onBusy(false)
    }
  }

  return (
    <section aria-label="Photos for your first page" className="mt-3 grid gap-2 rounded-xl bg-white/80 px-3.5 py-2.5 shadow-[0_0_0_1px_rgb(23_18_26/0.06)]">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || photos.length >= START_PHOTO_LIMIT} onClick={() => input.current?.click()} className={QUIET}>
          <ImagePlus size={15} /> Add photos
        </button>
        <span className="text-[12px] text-[#6B5F68]" role="status">{busy ? 'Opening photos…' : `${photos.length} of ${START_PHOTO_LIMIT} photos`}</span>
        <input
          ref={input}
          type="file"
          hidden
          multiple
          accept="image/*"
          onChange={(event) => {
            void pick(Array.from(event.currentTarget.files ?? []))
            event.currentTarget.value = ''
          }}
        />
      </div>
      {photos.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Selected photos">
          {photos.map((photo) => (
            <li key={photo.id} className="relative">
              <img src={photo.dataUrl} alt="" className="size-14 rounded-lg object-cover" />
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove ${photo.name}`}
                onClick={() => {
                  onPhotos(photos.filter((item) => item.id !== photo.id))
                  setError('')
                }}
                className={`absolute right-0 top-0 grid size-6 place-items-center rounded-full bg-white text-[#17121A] shadow-sm ${PRESS}`}
              >
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-[12px] text-[#982C50]">{error}</p>}
    </section>
  )
}
