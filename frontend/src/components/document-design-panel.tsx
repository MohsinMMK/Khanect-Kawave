import { useId } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { InformationCircleIcon } from "@hugeicons/core-free-icons"

import { SegmentedChoice } from "@/components/segmented-choice"
import { LinesChoiceCard, SwatchChoice } from "@/components/theme-preview"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  Field,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field"
import { RadioGroup } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { SectionTitle } from "@/components/workspace-heading"
import {
  DOCUMENT_ACCENTS,
  QUOTE_VALID_FOR_DAYS,
  type DocumentAppearance,
  type DocumentLayout,
} from "@/features/sales-documents/document-look"

const LAYOUTS: readonly { value: DocumentLayout; label: string }[] = [
  { value: "classic", label: "Classic" },
  { value: "split", label: "Split" },
  { value: "ledger", label: "Ledger" },
]

/** Rows drawn per layout tile: Ledger is the densest paper (as in Settings). */
const LAYOUT_LINES = { classic: 3, split: 4, ledger: 5 } as const

const SHOW_SWITCHES = [
  { key: "show_logo", label: "Logo" },
  { key: "show_line_details", label: "Line details" },
  { key: "show_discount", label: "Discount" },
  { key: "show_terms", label: "Terms" },
] as const

export type DocumentValidFor = (typeof QUOTE_VALID_FOR_DAYS)[number]

/**
 * A draft document's Design panel (owner-approved design, 12 Dec 2026):
 * Layout, Accent, Spacing, what the paper shows, and for a quote how long
 * the offer is valid (a shortcut that sets the draft's Valid until). There
 * is no Type control: no second font is bundled. The owner saves each
 * change with the draft as the paper redraws; the look is frozen into the
 * document when it is issued. Layout, Accent, Spacing and Show are the
 * choices Settings › Invoices & quotes uses.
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
      {showHeading ? <SectionTitle size="sm">Design</SectionTitle> : null}
      <Field>
        <FieldTitle id={layoutLabel}>Layout</FieldTitle>
        <RadioGroup
          aria-labelledby={layoutLabel}
          disabled={disabled}
          value={appearance.layout}
          onValueChange={(value) => {
            const chosen = LAYOUTS.find((item) => item.value === value)
            if (chosen) patch({ layout: chosen.value })
          }}
          className="grid grid-cols-3"
        >
          {LAYOUTS.map((layout) => (
            <LinesChoiceCard
              key={layout.value}
              value={layout.value}
              lines={LAYOUT_LINES[layout.value]}
              paper
            >
              {layout.label}
            </LinesChoiceCard>
          ))}
        </RadioGroup>
      </Field>
      <Field>
        <FieldTitle id={accentLabel}>Accent</FieldTitle>
        <RadioGroup
          aria-labelledby={accentLabel}
          disabled={disabled}
          value={appearance.accent}
          onValueChange={(value) => {
            const chosen = DOCUMENT_ACCENTS.find((item) => item.value === value)
            if (chosen) patch({ accent: chosen.value })
          }}
          className="flex flex-row flex-wrap"
        >
          {DOCUMENT_ACCENTS.map((accent) => (
            <SwatchChoice
              key={accent.value}
              value={accent.value}
              color={accent.value}
              label={accent.label}
            />
          ))}
        </RadioGroup>
      </Field>
      <Field>
        <FieldTitle aria-hidden="true">Spacing</FieldTitle>
        <SegmentedChoice
          label="Spacing"
          value={appearance.spacing}
          fill
          size="default"
          options={[
            { value: "roomy", text: "Roomy", disabled },
            { value: "tight", text: "Tight", disabled },
          ]}
          onValueChange={(value) =>
            patch({ spacing: value === "tight" ? "tight" : "roomy" })
          }
        />
      </Field>
      <FieldSet density="compact">
        <FieldLegend variant="label" className="mb-0">
          Show
        </FieldLegend>
        {SHOW_SWITCHES.map((item) => {
          const id = `quote-design-${item.key}`
          return (
            <Field key={item.key} orientation="horizontal">
              <FieldLabel htmlFor={id}>{item.label}</FieldLabel>
              <Switch
                id={id}
                checked={appearance[item.key]}
                disabled={disabled}
                onCheckedChange={(checked) => patch({ [item.key]: checked })}
              />
            </Field>
          )
        })}
      </FieldSet>
      {onValidForChange ? (
        <Field>
          <FieldTitle aria-hidden="true">Valid for</FieldTitle>
          <SegmentedChoice
            label="Valid for, in days"
            value={validFor === null ? "" : String(validFor)}
            fill
            size="default"
            options={QUOTE_VALID_FOR_DAYS.map((days) => ({
              value: String(days),
              text: String(days),
              name: `${days} days`,
              disabled,
            }))}
            onValueChange={(value) => {
              const days = QUOTE_VALID_FOR_DAYS.find(
                (choice) => String(choice) === value
              )
              if (days) onValidForChange(days)
            }}
          />
        </Field>
      ) : null}
      <Alert variant="info" role="note" className="mt-auto">
        <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
        <AlertDescription>
          {lookLocal
            ? "This look shows here for now. It will be saved once saving looks is available."
            : "The look is saved with each version. Sent versions never change."}
        </AlertDescription>
      </Alert>
    </div>
  )
}
