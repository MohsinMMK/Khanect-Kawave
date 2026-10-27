import { Fragment, useState } from "react"

import { Button } from "@/components/ui/button"
import { RecordPanel } from "@/components/ui/record-panel"
import { lookupPhotoUrl } from "@/lib/api"

import { joinWords, sourceAtStart, type SourcedValue } from "./add-item-scan"

/** A form field Scan to fill set from outside sources. */
export type ScanFillField =
  | "brand"
  | "product"
  | "name"
  | "category"
  | "memory"
  | "storage"
  | "size"
  | "color"

/** One field Scan to fill set, as the result lists it. */
export type ScanFillRow = {
  field: ScanFillField
  label: string
  /** What staff see: "Samsung". */
  value: string
  /** What the form holds for it: a brand, product or category id, or the text. */
  held: string
  /** What the form held before, so Undo can put it back. */
  before: string | null
  sourceName: string | null
  /** Other sources' values the field can switch to. */
  alternatives: SourcedValue[]
}

/** What one outside answer filled in Add item. */
export type ScanFill = {
  via: "barcode" | "imei"
  rows: ScanFillRow[]
  specifications: { name: string; value: string; sourceName: string | null }[]
  photos: { url: string; sourceName: string }[]
}

/** An empty field staff still fill, and the control it focuses. */
export type StillToFill = { label: string; fieldId: string }

/**
 * What Scan to fill took from outside sources, under the scan field: each
 * filled field with its value and source, other sources' values to switch
 * to, the fields still empty, and the product photos to save with the item.
 * Undo puts back every field the scan filled that staff haven't changed.
 */
export function AddItemScanResult({
  fill,
  missing,
  photo,
  disabled,
  onPhotoChange,
  onSwitch,
  onUndo,
}: {
  fill: ScanFill
  missing: readonly StillToFill[]
  /** The chosen photo's URL, or none. */
  photo: string | null
  disabled: boolean
  onPhotoChange: (url: string | null) => void
  onSwitch: (row: ScanFillRow, choice: SourcedValue) => void
  onUndo: () => void
}) {
  // Photos the browser couldn't show are left out, so none is saved blind.
  const [failed, setFailed] = useState<readonly string[]>([])
  const photos = fill.photos.filter((entry) => !failed.includes(entry.url))
  const chosen = photos.find((entry) => entry.url === photo)
  const specSources = [
    ...new Set(
      fill.specifications.flatMap((spec) =>
        spec.sourceName ? [spec.sourceName] : []
      )
    ),
  ]
  const filledAny = fill.rows.length > 0 || fill.specifications.length > 0

  function dropPhoto(url: string) {
    setFailed((current) => [...current, url])
    if (url === photo)
      onPhotoChange(photos.find((entry) => entry.url !== url)?.url ?? null)
  }

  return (
    <RecordPanel
      variant="muted"
      padding="sm"
      spacing="compact"
      className="flex flex-col"
      role="group"
      aria-label="Scan result"
    >
      {filledAny ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">Filled by the scan</p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={onUndo}
            >
              Undo
            </Button>
          </div>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
            {fill.rows.map((row) => (
              <Fragment key={row.field}>
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd className="flex min-w-0 flex-col gap-1">
                  <span className="break-words">
                    {row.value}
                    {row.sourceName ? (
                      <span className="text-xs text-muted-foreground">
                        {" · "}
                        {sourceAtStart(row.sourceName)}
                      </span>
                    ) : null}
                  </span>
                  {row.alternatives.length > 0 ? (
                    <span className="text-xs text-foreground/70">
                      Also:{" "}
                      {row.alternatives.map((choice, index) => (
                        <Fragment key={`${choice.sourceName}:${choice.value}`}>
                          {index > 0 ? ", " : null}
                          <Button
                            type="button"
                            variant="link"
                            size="inline-link"
                            disabled={disabled}
                            aria-label={`Use ${choice.value} from ${choice.sourceName}`}
                            onClick={() => onSwitch(row, choice)}
                          >
                            {choice.value}
                          </Button>{" "}
                          ({sourceAtStart(choice.sourceName)})
                        </Fragment>
                      ))}
                    </span>
                  ) : null}
                </dd>
              </Fragment>
            ))}
            {fill.specifications.length > 0 ? (
              <>
                <dt className="text-muted-foreground">Specifications</dt>
                <dd className="flex min-w-0 flex-col">
                  <span className="break-words">
                    {fill.specifications.length}
                    {specSources.length > 0 ? (
                      <span className="text-xs text-muted-foreground">
                        {" · "}
                        {sourceAtStart(joinWords(specSources))}
                      </span>
                    ) : null}
                  </span>
                </dd>
              </>
            ) : null}
          </dl>
        </>
      ) : null}
      {missing.length > 0 ? (
        <p className="text-sm text-foreground/70">
          Still to fill:{" "}
          {missing.map((entry, index) => (
            <Fragment key={entry.fieldId}>
              {index > 0 ? ", " : null}
              <Button
                type="button"
                variant="link"
                size="inline-link"
                onClick={() => document.getElementById(entry.fieldId)?.focus()}
              >
                {entry.label}
              </Button>
            </Fragment>
          ))}
        </p>
      ) : null}
      {photos.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div
            role="group"
            aria-label="Photo to save with the item"
            className="flex flex-wrap gap-2"
          >
            {photos.map((entry, index) => {
              const selected = entry.url === photo
              return (
                <RecordPanel
                  key={entry.url}
                  render={<button type="button" disabled={disabled} />}
                  interactive="selectable"
                  data-selected={selected}
                  aria-pressed={selected}
                  aria-label={`Photo ${index + 1} from ${entry.sourceName}`}
                  onClick={() => onPhotoChange(selected ? null : entry.url)}
                >
                  <img
                    src={lookupPhotoUrl(entry.url)}
                    alt=""
                    loading="lazy"
                    className="size-16 object-contain"
                    onError={() => dropPhoto(entry.url)}
                  />
                </RecordPanel>
              )
            })}
          </div>
          <p className="text-xs text-foreground/70">
            {chosen
              ? `Saved as the item’s photo. From ${chosen.sourceName}.`
              : "No photo is saved. Choose one to add it."}
          </p>
        </div>
      ) : null}
    </RecordPanel>
  )
}
