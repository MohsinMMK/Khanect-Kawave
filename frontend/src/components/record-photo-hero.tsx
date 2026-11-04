import { useState, type ReactNode } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { IconTile } from "@/components/icon-tile"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

/** One photo of the record, its id and where to load it. */
export type RecordPhoto = { id: string; url: string }

/**
 * The top of a product record's Details (owner decision, 27 Oct 2026): its
 * photo first, then the brand with its logo and the product's name, so the
 * phone is recognised before its detail rows. A wide column puts the photo
 * beside the names; a narrow one (phones) stacks the photo over them, the
 * column's width. More than one photo adds thumbnails to switch between.
 *
 * Without a photo (still loading, unavailable or never added) the block
 * stays one compact row: the brand logo or kind icon in a `hero` tile, the
 * names and a short state, with Add photo or Retry photo beside it. There is
 * never a large empty box.
 */
export function RecordPhotoHero({
  photos,
  status = "ready",
  onRetry,
  alt,
  caption,
  brand,
  title,
  subtitle,
  fallbackIcon,
  onManagePhotos,
}: {
  /** The record's photos, the main one first. */
  photos: readonly RecordPhoto[]
  status?: "pending" | "error" | "ready"
  onRetry?: () => void
  /** What the photo shows, for people who cannot see it. */
  alt: string
  /** A short note under the photo, such as that the color may differ. */
  caption?: string
  brand?: { name: string; logoUrl?: string }
  /** The product's name. */
  title: ReactNode
  /** A line under the name, such as the item's color and storage. */
  subtitle?: ReactNode
  /** The kind's icon when there is neither photo nor brand logo. */
  fallbackIcon: IconSvgElement
  /** Opens the photo manager for people who may change photos. */
  onManagePhotos?: () => void
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const shown =
    status === "ready"
      ? (photos.find((photo) => photo.id === selectedId) ?? photos[0])
      : undefined

  const names = (
    <>
      {brand?.name ? (
        <p
          data-slot="record-photo-hero-brand"
          className="flex min-w-0 items-center gap-2 text-sm text-foreground/70"
        >
          {shown && brand.logoUrl ? (
            <img
              src={brand.logoUrl}
              alt=""
              className="size-5 shrink-0 object-contain"
            />
          ) : null}
          <bdi dir="auto" className="truncate">
            {brand.name}
          </bdi>
        </p>
      ) : null}
      <p className="min-w-0 font-heading text-lg font-medium [overflow-wrap:anywhere]">
        <bdi dir="auto">{title}</bdi>
      </p>
      {subtitle ? (
        <p className="min-w-0 text-sm [overflow-wrap:anywhere] text-foreground/70">
          <bdi dir="auto">{subtitle}</bdi>
        </p>
      ) : null}
    </>
  )

  if (!shown)
    return (
      <div
        data-slot="record-photo-hero"
        data-state={status === "ready" ? "empty" : status}
        className="flex min-w-0 items-center gap-3"
      >
        <IconTile size="hero">
          {brand?.logoUrl ? (
            <img
              src={brand.logoUrl}
              alt=""
              className="size-full object-contain p-2"
            />
          ) : (
            <HugeiconsIcon icon={fallbackIcon} aria-hidden="true" />
          )}
        </IconTile>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {names}
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            {status === "pending" ? (
              <p role="status" className="text-foreground/70">
                Loading product photo…
              </p>
            ) : status === "error" ? (
              <>
                <p role="alert" className="text-foreground/70">
                  Photo unavailable.
                </p>
                {onRetry ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onRetry}
                  >
                    Retry photo
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                <p className="text-foreground/70">No photo yet</p>
                {onManagePhotos ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onManagePhotos}
                  >
                    Add photo
                  </Button>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
    )

  return (
    <div
      data-slot="record-photo-hero"
      data-state="photo"
      className="@container/photo-hero min-w-0"
    >
      <div className="flex min-w-0 flex-col gap-4 @md/photo-hero:flex-row @md/photo-hero:items-center">
        <figure className="flex min-w-0 flex-col gap-2 @md/photo-hero:w-48 @md/photo-hero:shrink-0">
          <IconTile size="showcase">
            <img
              src={shown.url}
              alt={alt}
              className="size-full object-contain p-3"
            />
          </IconTile>
          {caption ? (
            <figcaption className="text-xs text-foreground/70">
              {caption}
            </figcaption>
          ) : null}
        </figure>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {names}
          {photos.length > 1 ? (
            <div className="pt-2">
              <ToggleGroup
                aria-label="Photos"
                variant="outline"
                value={[shown.id]}
                // One photo always shows: pressing it again keeps it.
                onValueChange={(next) => {
                  const [id] = next
                  if (id) setSelectedId(String(id))
                }}
              >
                {photos.map((photo, index) => (
                  <ToggleGroupItem
                    key={photo.id}
                    value={photo.id}
                    aria-label={`Show photo ${index + 1}`}
                  >
                    <img
                      src={photo.url}
                      alt=""
                      className="size-6 object-contain"
                    />
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          ) : null}
          {onManagePhotos ? (
            <div className="flex pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onManagePhotos}
              >
                Manage photos
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
