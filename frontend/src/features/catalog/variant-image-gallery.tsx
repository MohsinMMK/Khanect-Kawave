import { useBusinessAction } from "@/lib/use-business-action"
import { SectionTitle } from "@/components/workspace-heading"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"

import { errorMessage } from "@/components/form-utils"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  createVariantImage,
  deleteVariantImage,
  fetchVariantImages,
  updateVariantImage,
  variantImageUrl,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { VariantImage } from "@/lib/types"

async function prepareImage(
  file: File
): Promise<{ bytes_base64: string; mime: string }> {
  if (!["image/png", "image/webp", "image/jpeg"].includes(file.type)) {
    throw new Error("Choose a PNG, WebP, or JPEG image.")
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error("Choose a source image under 20 MB.")
  }
  const bitmap = await createImageBitmap(file)
  try {
    let scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
    for (let attempt = 0; attempt < 7; attempt++) {
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext("2d")
      if (!context)
        throw new Error("Image processing unavailable in this browser.")
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (value) =>
            value
              ? resolve(value)
              : reject(new Error("Image could not be compressed.")),
          "image/webp",
          Math.max(0.45, 0.85 - attempt * 0.07)
        )
      })
      if (blob.size <= 1024 * 1024) {
        const bytes_base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => {
            if (typeof reader.result === "string")
              resolve(reader.result.split(",")[1] ?? "")
            else reject(new Error("Image could not be read."))
          }
          reader.onerror = () => reject(new Error("Image could not be read."))
          reader.readAsDataURL(blob)
        })
        return { bytes_base64, mime: blob.type }
      }
      scale *= 0.75
    }
    throw new Error(
      "Image remains over 1 MB after compression. Choose a smaller image."
    )
  } finally {
    bitmap.close()
  }
}

export function VariantImageGallery({
  variantId,
  canWrite,
}: {
  variantId: string
  canWrite: boolean
}) {
  const businessAction = useBusinessAction()

  const client = useQueryClient()
  const queryKey = keys.variantImages(variantId)
  const images = useQuery({
    queryKey,
    queryFn: () => fetchVariantImages(variantId),
  })
  const [busy, setBusy] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const visible = (images.data ?? [])
    .filter((image) => image.is_active)
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
  const primary = visible.find((image) => image.is_primary) ?? visible[0]

  async function mutate(action: () => Promise<unknown>) {
    setError(null)
    setBusy(true)
    try {
      await action()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      await client.invalidateQueries({ queryKey })
      setBusy(false)
    }
  }

  async function reorder(image: VariantImage, direction: -1 | 1) {
    const currentIndex = visible.findIndex((entry) => entry.id === image.id)
    const targetIndex = currentIndex + direction
    const other = visible[targetIndex]
    if (targetIndex < 0 || targetIndex >= visible.length || !other) return
    await mutate(async () => {
      await businessAction(() =>
        updateVariantImage(variantId, image.id, {
          position: other.position,
        })
      )
      await businessAction(() =>
        updateVariantImage(variantId, other.id, {
          position: image.position,
        })
      )
    })
  }

  return (
    <section aria-label="Item images" className="mt-6 border-t pt-6">
      <SectionTitle level={3} size="sm">
        Images
      </SectionTitle>
      {images.isPending ? (
        <p className="mt-3 text-muted-foreground">Loading images…</p>
      ) : null}
      {images.isError ? (
        <div
          role="alert"
          className="mt-3 flex items-center gap-2 text-destructive"
        >
          Images unavailable.
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void images.refetch()}
          >
            Retry images
          </Button>
        </div>
      ) : null}
      {!images.isPending && !images.isError && !primary ? (
        <Empty className="min-h-36">
          <EmptyHeader>
            <EmptyTitle>No images yet</EmptyTitle>
            <EmptyDescription>
              {canWrite
                ? "Upload an image to show this item."
                : "No images saved for this item."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {primary ? (
        <RecordPanel render={<figure />} variant="muted" className="mt-4">
          <img
            src={variantImageUrl(variantId, primary.id)}
            alt={`${primary.is_primary ? "Primary" : "Item"} image for this item`}
            className="aspect-square w-full object-contain"
          />
          <figcaption className="px-3 py-2 text-xs text-muted-foreground">
            Primary image
          </figcaption>
        </RecordPanel>
      ) : null}
      {visible.length > 0 ? (
        <ul className="mt-4 grid grid-cols-2 gap-3">
          {visible.map((image, index) => (
            <RecordPanel key={image.id} render={<li />} padding="sm">
              <img
                src={variantImageUrl(variantId, image.id)}
                alt={`Item image ${index + 1}`}
                className="aspect-square w-full object-contain"
              />
              <p className="mt-2 text-xs text-muted-foreground">
                {image.is_primary ? "Primary" : `Image ${index + 1}`}
              </p>
              {canWrite ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {!image.is_primary ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void mutate(() =>
                          businessAction(() =>
                            updateVariantImage(variantId, image.id, {
                              is_primary: true,
                            })
                          )
                        )
                      }
                      aria-label={`Set image ${index + 1} as primary`}
                    >
                      Make primary
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || index === 0}
                    onClick={() => void reorder(image, -1)}
                    aria-label={`Move image ${index + 1} earlier`}
                  >
                    Earlier
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || index === visible.length - 1}
                    onClick={() => void reorder(image, 1)}
                    aria-label={`Move image ${index + 1} later`}
                  >
                    Later
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => {
                      if (confirmDeleteId === image.id) {
                        setConfirmDeleteId(null)
                        void mutate(() =>
                          businessAction(() =>
                            deleteVariantImage(variantId, image.id)
                          )
                        )
                      } else {
                        setConfirmDeleteId(image.id)
                      }
                    }}
                    onBlur={() => {
                      if (confirmDeleteId === image.id) setConfirmDeleteId(null)
                    }}
                    aria-label={`${confirmDeleteId === image.id ? "Confirm delete" : "Delete"} image ${index + 1}`}
                  >
                    {confirmDeleteId === image.id ? "Confirm delete" : "Delete"}
                  </Button>
                </div>
              ) : null}
            </RecordPanel>
          ))}
        </ul>
      ) : null}
      {canWrite ? (
        <div className="mt-4 flex flex-col gap-2">
          <label htmlFor="variant-image-upload" className="text-sm font-medium">
            Add image (PNG, WebP, JPEG; max 1 MB after resize)
          </label>
          <Input
            id="variant-image-upload"
            type="file"
            accept="image/png,image/webp,image/jpeg"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (file)
                void mutate(async () => {
                  const data = await prepareImage(file)
                  await businessAction(() =>
                    createVariantImage(variantId, {
                      ...data,
                      position: visible.length,
                      is_primary: visible.length === 0,
                    })
                  )
                })
            }}
          />
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
