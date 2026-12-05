import { useRef, type ReactNode } from "react"
import {
  Delete02Icon,
  Image01Icon,
  ImageAdd01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/** One photo of the record, its id and where to load it. */
export type RecordPhoto = { id: string; url: string }

/** The picture's box: a small square tile at the start of the header. */
const PICTURE =
  "relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted text-muted-foreground"

/** A picture that can be pressed: it fills its tile and shows a focus ring. */
const PICTURE_BUTTON =
  "group/photo flex size-full items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"

/** The icon that shows over a picture while it is hovered or focused. */
const PICTURE_HINT =
  "pointer-events-none absolute inset-0 flex items-center justify-center bg-background/80 text-foreground opacity-0 transition-opacity duration-(--duration-quick) group-hover/photo:opacity-100 group-focus-visible/photo:opacity-100 [&_svg]:size-5"

/**
 * The top of a product record (owner decisions, 27 Oct and 14 Nov 2026): a
 * small picture at the start, like a logo, with two lines beside it: the
 * product's name, then what tells this one apart (color and storage). It
 * is the same small picture the tables show, so the header stays short.
 *
 * The picture carries its own actions and no words. Without a photo the
 * tile shows the brand logo or kind icon, and for people who may change
 * photos pressing it opens the photo manager. With a photo, pressing it
 * opens a small menu: Change photo, and Remove photo when the caller can
 * remove one. The record's other photos live in the photo manager.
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
  onRemovePhoto,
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
  /** The second line, such as the item's color and storage; the brand's name when left out. */
  subtitle?: ReactNode
  /** The kind's icon when there is neither photo nor brand logo. */
  fallbackIcon: IconSvgElement
  /** Opens the photo manager for people who may change photos. */
  onManagePhotos?: () => void
  /** Removes the photo that is showing, for people who may change photos. */
  onRemovePhoto?: (photo: RecordPhoto) => void
}) {
  const shown = status === "ready" ? photos[0] : undefined

  const placeholder = brand?.logoUrl ? (
    <img src={brand.logoUrl} alt="" className="size-8 object-contain" />
  ) : (
    <HugeiconsIcon icon={fallbackIcon} aria-hidden="true" className="size-6" />
  )

  let picture: ReactNode
  if (shown) {
    const image = (
      <img src={shown.url} alt={alt} className="size-full object-contain" />
    )
    picture = onManagePhotos ? (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label="Photo options"
              className={PICTURE_BUTTON}
            />
          }
        >
          {image}
          <span className={PICTURE_HINT}>
            <HugeiconsIcon icon={Image01Icon} aria-hidden="true" />
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" width="content">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={onManagePhotos}>
              <HugeiconsIcon icon={Image01Icon} aria-hidden="true" />
              Change photo
            </DropdownMenuItem>
            {onRemovePhoto ? (
              <DropdownMenuItem
                variant="destructive"
                onClick={() => onRemovePhoto(shown)}
              >
                <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                Remove photo
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : (
      image
    )
  } else if (status === "pending") {
    picture = (
      <>
        {placeholder}
        <span role="status" className="sr-only">
          Loading product photo…
        </span>
      </>
    )
  } else if (status === "ready" && onManagePhotos) {
    picture = (
      <button
        type="button"
        aria-label="Add a photo"
        className={PICTURE_BUTTON}
        onClick={onManagePhotos}
      >
        {placeholder}
        <span className={PICTURE_HINT}>
          <HugeiconsIcon icon={ImageAdd01Icon} aria-hidden="true" />
        </span>
      </button>
    )
  } else {
    picture = placeholder
  }

  const secondLine = subtitle ?? brand?.name
  return (
    <figure
      data-slot="record-photo-hero"
      data-state={shown ? "photo" : status === "ready" ? "empty" : status}
      className="flex min-w-0 items-center gap-3"
    >
      <div className={PICTURE}>{picture}</div>
      <figcaption className="flex min-w-0 flex-1 flex-col">
        <p className="min-w-0 truncate text-sm font-medium">
          <bdi dir="auto">{title}</bdi>
        </p>
        {secondLine ? (
          <p
            data-slot="record-photo-hero-detail"
            className="min-w-0 truncate text-sm text-foreground/70"
          >
            <bdi dir="auto">{secondLine}</bdi>
          </p>
        ) : null}
        {status === "error" ? (
          <p className="flex min-w-0 items-center gap-2 text-xs text-foreground/70">
            <span role="alert">Photo unavailable.</span>
            {onRetry ? (
              <Button
                type="button"
                variant="link"
                size="text-link"
                onClick={onRetry}
              >
                Retry photo
              </Button>
            ) : null}
          </p>
        ) : caption && shown ? (
          <p className="truncate text-xs text-foreground/70">{caption}</p>
        ) : null}
      </figcaption>
    </figure>
  )
}

/** The new record's cover: the same tile, larger, at the top of the page. */
const NEW_PICTURE =
  "relative flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-muted text-muted-foreground"

/** The photo types the server keeps for an item. */
const PHOTO_TYPES = "image/png,image/webp,image/jpeg"

/**
 * A new record's picture, on top of its page like a Notion cover (Add item,
 * owner direction 5 Dec 2026): the photo chosen so far, or the kind's icon.
 * Pressing the empty tile picks a photo; a chosen photo opens Change photo
 * and Remove photo. Nothing uploads here: the caller keeps the choice and
 * saves it after the record is created.
 */
export function RecordNewPicture({
  photoUrl,
  alt,
  fallbackIcon,
  disabled = false,
  onPick,
  onRemove,
}: {
  /** The photo to show: a source's photo or a picked file's object URL. */
  photoUrl: string | null
  /** What the photo shows, for people who cannot see it. */
  alt: string
  fallbackIcon: IconSvgElement
  disabled?: boolean
  onPick: (file: File) => void
  onRemove: () => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const pick = () => fileRef.current?.click()
  const image = photoUrl ? (
    <img src={photoUrl} alt={alt} className="size-full object-contain" />
  ) : (
    <HugeiconsIcon icon={fallbackIcon} aria-hidden="true" className="size-8" />
  )
  return (
    <div data-slot="record-new-picture" className={NEW_PICTURE}>
      <input
        ref={fileRef}
        type="file"
        accept={PHOTO_TYPES}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) onPick(file)
        }}
      />
      {photoUrl ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={
              <button
                type="button"
                aria-label="Photo options"
                className={PICTURE_BUTTON}
              />
            }
          >
            {image}
            <span className={PICTURE_HINT}>
              <HugeiconsIcon icon={Image01Icon} aria-hidden="true" />
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" width="content">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={pick}>
                <HugeiconsIcon icon={Image01Icon} aria-hidden="true" />
                Change photo
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={onRemove}>
                <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                Remove photo
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <button
          type="button"
          aria-label="Add a photo"
          disabled={disabled}
          className={PICTURE_BUTTON}
          onClick={pick}
        >
          {image}
          <span className={PICTURE_HINT}>
            <HugeiconsIcon icon={ImageAdd01Icon} aria-hidden="true" />
          </span>
        </button>
      )}
    </div>
  )
}
