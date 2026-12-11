import { useId } from "react"
import { Toggle } from "@base-ui/react/toggle"
import { ToggleGroup } from "@base-ui/react/toggle-group"
import { HugeiconsIcon } from "@hugeicons/react"
import { InformationCircleIcon } from "@hugeicons/core-free-icons"

import { SegmentedChoice } from "@/components/segmented-choice"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import {
  DOCUMENT_ACCENTS,
  QUOTE_VALID_FOR_DAYS,
  type DocumentAppearance,
  type DocumentLayout,
} from "@/features/sales-documents/document-look"
import { accentName } from "@/features/sales-documents/look-paper-model"
import { cn } from "@/lib/utils"
import "@/features/sales-documents/look-paper.css"

const LAYOUTS: readonly { value: DocumentLayout; label: string }[] = [
  { value: "classic", label: "Classic" },
  { value: "split", label: "Split" },
  { value: "ledger", label: "Ledger" },
]

const SHOW_SWITCHES = [
  { key: "show_logo", label: "Logo" },
  { key: "show_line_details", label: "Line details" },
  { key: "show_discount", label: "Discount" },
  { key: "show_terms", label: "Terms" },
] as const

export type DocumentValidFor = (typeof QUOTE_VALID_FOR_DAYS)[number]

/** A small drawing of a layout, for its choice tile. */
function LayoutSketch({ layout }: { layout: DocumentLayout }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-12 w-full flex-col gap-1 rounded-md bg-muted p-2",
        layout === "ledger" && "pt-1"
      )}
    >
      <span
        className={cn(
          "h-1.5 rounded-xs bg-muted-foreground/40",
          layout === "ledger" ? "w-full" : "w-1/2"
        )}
      />
      {layout === "split" ? (
        <span className="flex gap-1">
          <span className="h-1 w-1/3 rounded-xs bg-muted-foreground/24" />
          <span className="h-1 flex-1 rounded-xs bg-muted-foreground/24" />
        </span>
      ) : (
        <span className="h-1 w-full rounded-xs bg-muted-foreground/24" />
      )}
      <span className="h-1 w-full rounded-xs bg-muted-foreground/24" />
    </span>
  )
}

function PanelLabel({ id, children }: { id?: string; children: string }) {
  return (
    <p id={id} className="text-xs font-medium text-muted-foreground">
      {children}
    </p>
  )
}

/**
 * A draft document's Design panel (owner-approved design, 12 Dec 2026):
 * Layout, Accent, Spacing, what the paper shows, and for a quote how long
 * the offer is valid. There is no Type control: no second font is bundled.
 * The owner saves each change with the draft as the paper redraws; the look
 * is frozen into the document when it is issued.
 */
export function DocumentDesignPanel({
  appearance,
  onChange,
  validFor,
  onValidForChange,
  lookLocal = false,
  disabled = false,
  showHeading = true,
}: {
  /** The look the paper shows now (the draft's own, or the shop default). */
  appearance: DocumentAppearance
  onChange: (next: DocumentAppearance) => void
  /** The Valid for choice matching the draft's end date; null for none. */
  validFor: DocumentValidFor | null
  /** Absent for sales orders, which carry no offer. */
  onValidForChange?: (days: DocumentValidFor) => void
  /** This server does not store the look yet; it stays on this screen. */
  lookLocal?: boolean
  disabled?: boolean
  /** False inside the phone sheet, whose own title says Design. */
  showHeading?: boolean
}) {
  const layoutLabel = useId()
  const accentLabel = useId()
  const patch = (next: Partial<DocumentAppearance>) =>
    onChange({ ...appearance, ...next })
  return (
    <div className="flex min-h-full flex-col gap-6 p-4">
      {showHeading ? <h2 className="text-sm font-medium">Design</h2> : null}
      <div className="flex flex-col gap-2">
        <PanelLabel id={layoutLabel}>Layout</PanelLabel>
        <ToggleGroup
          aria-labelledby={layoutLabel}
          disabled={disabled}
          value={[appearance.layout]}
          onValueChange={(values) => {
            const chosen = LAYOUTS.find((item) => item.value === values[0])
            if (chosen) patch({ layout: chosen.value })
          }}
          className="grid grid-cols-3 gap-2"
        >
          {LAYOUTS.map((layout) => (
            <Toggle
              key={layout.value}
              value={layout.value}
              className="group flex min-w-0 flex-col items-center gap-2 rounded-lg text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring data-pressed:text-foreground"
            >
              <span className="flex w-full rounded-lg border p-1 transition-colors duration-(--duration-quick) ease-(--ease-out) group-data-pressed:border-primary group-data-pressed:ring-1 group-data-pressed:ring-primary">
                <LayoutSketch layout={layout.value} />
              </span>
              {layout.label}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-col gap-2">
        <PanelLabel id={accentLabel}>Accent</PanelLabel>
        <ToggleGroup
          aria-labelledby={accentLabel}
          disabled={disabled}
          value={[appearance.accent]}
          onValueChange={(values) => {
            const chosen = DOCUMENT_ACCENTS.find(
              (item) => item.value === values[0]
            )
            if (chosen) patch({ accent: chosen.value })
          }}
          className="flex flex-wrap gap-2"
        >
          {DOCUMENT_ACCENTS.map((accent) => (
            <Toggle
              key={accent.value}
              value={accent.value}
              aria-label={accent.label}
              title={accent.label}
              className="flex size-8 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring data-pressed:ring-2 data-pressed:ring-foreground"
            >
              <span
                data-look-swatch={accentName(accent.value)}
                className="size-6 rounded-full ring-1 ring-border"
              />
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-col gap-2">
        <PanelLabel>Spacing</PanelLabel>
        <SegmentedChoice
          label="Spacing"
          value={appearance.spacing}
          fill
          size="default"
          options={[
            { value: "roomy", text: "Roomy" },
            { value: "tight", text: "Tight" },
          ]}
          onValueChange={(value) =>
            patch({ spacing: value === "tight" ? "tight" : "roomy" })
          }
        />
      </div>
      <div className="flex flex-col gap-1">
        <PanelLabel>Show</PanelLabel>
        {SHOW_SWITCHES.map((item) => {
          const id = `quote-design-${item.key}`
          return (
            <div
              key={item.key}
              className="flex min-h-9 items-center justify-between gap-3"
            >
              <Label htmlFor={id}>{item.label}</Label>
              <Switch
                id={id}
                checked={appearance[item.key]}
                disabled={disabled}
                onCheckedChange={(checked) => patch({ [item.key]: checked })}
              />
            </div>
          )
        })}
      </div>
      {onValidForChange ? (
        <div className="flex flex-col gap-2">
          <PanelLabel>Valid for</PanelLabel>
          <SegmentedChoice
            label="Valid for, in days"
            value={validFor === null ? "" : String(validFor)}
            fill
            size="default"
            options={QUOTE_VALID_FOR_DAYS.map((days) => ({
              value: String(days),
              text: String(days),
              name: `${days} days`,
            }))}
            onValueChange={(value) => {
              const days = QUOTE_VALID_FOR_DAYS.find(
                (choice) => String(choice) === value
              )
              if (days) onValidForChange(days)
            }}
          />
        </div>
      ) : null}
      <div className="mt-auto flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        <HugeiconsIcon
          icon={InformationCircleIcon}
          aria-hidden="true"
          className="mt-px size-3.5 shrink-0"
        />
        <p role="status">
          {lookLocal
            ? "This look shows here for now. It will be saved once saving looks is available."
            : "The look is saved with each version. Sent versions never change."}
        </p>
      </div>
    </div>
  )
}
