import { Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { SegmentedChoice } from "@/components/segmented-choice"
import { SettingsRow } from "@/components/settings-rows"
import { LinesChoiceCard, SwatchChoice } from "@/components/theme-preview"
import { RadioGroup } from "@/components/ui/radio-group"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useT } from "@/lib/i18n/i18n"

import {
  DOCUMENT_LOOK_ACCENTS,
  DOCUMENT_LOOK_LAYOUTS,
  DOCUMENT_LOOK_SHOWS,
  DOCUMENT_LOOK_SPACINGS,
  type DocumentLook,
} from "./document-settings-look"

/** Rows drawn per layout tile: Ledger is the densest paper. */
const LAYOUT_LINES = { classic: 3, split: 4, ledger: 5 } as const

/**
 * Invoices & quotes › Look: the default layout as drawn paper tiles, the
 * accent swatches (paper colours from the allow-list), spacing and what the
 * paper shows. Each change edits the page draft; the page's save bar saves.
 */
export function DocumentLookRows({
  look,
  disabled,
  error,
  onChange,
}: {
  look: DocumentLook
  disabled: boolean
  /** A server refusal of the look (an accent outside the list). */
  error?: string
  onChange: (look: DocumentLook) => void
}) {
  const t = useT()
  const accents = DOCUMENT_LOOK_ACCENTS.some(
    (accent) => accent.value === look.accent
  )
    ? DOCUMENT_LOOK_ACCENTS
    : [...DOCUMENT_LOOK_ACCENTS, { value: look.accent, name: "saved" as const }]
  return (
    <>
      <SettingsRow label={t("settings.documents.look.layout")}>
        {(control) => (
          <RadioGroup
            {...control}
            disabled={disabled}
            value={look.layout}
            onValueChange={(value) => {
              const layout = DOCUMENT_LOOK_LAYOUTS.find(
                (item) => item === value
              )
              if (layout) onChange({ ...look, layout })
            }}
            className="grid grid-cols-3 @md/field-group:w-72!"
          >
            {DOCUMENT_LOOK_LAYOUTS.map((layout) => (
              <LinesChoiceCard
                key={layout}
                value={layout}
                lines={LAYOUT_LINES[layout]}
                paper
              >
                {t(`settings.documents.look.layout.${layout}`)}
              </LinesChoiceCard>
            ))}
          </RadioGroup>
        )}
      </SettingsRow>
      <SettingsRow label={t("settings.documents.look.accent")} error={error}>
        {(control) => (
          <RadioGroup
            {...control}
            disabled={disabled}
            value={look.accent}
            onValueChange={(value) => {
              if (typeof value === "string")
                onChange({ ...look, accent: value })
            }}
            className="flex flex-row flex-wrap @md/field-group:w-auto! @md/field-group:justify-end"
          >
            {accents.map((accent) => (
              <SwatchChoice
                key={accent.value}
                value={accent.value}
                color={accent.value}
                label={t(`settings.documents.look.accent.${accent.name}`)}
              />
            ))}
          </RadioGroup>
        )}
      </SettingsRow>
      <SettingsRow label={t("settings.documents.look.spacing")}>
        <div className="flex @md/field-group:justify-end">
          <SegmentedChoice
            label={t("settings.documents.look.spacing")}
            value={look.spacing}
            size="default"
            options={DOCUMENT_LOOK_SPACINGS.map((spacing) => ({
              value: spacing,
              text: t(`settings.documents.look.spacing.${spacing}`),
              disabled,
            }))}
            onValueChange={(value) => {
              const spacing = DOCUMENT_LOOK_SPACINGS.find(
                (item) => item === value
              )
              if (spacing) onChange({ ...look, spacing })
            }}
          />
        </div>
      </SettingsRow>
      <SettingsRow label={t("settings.documents.look.show")}>
        {(control) => (
          <ToggleGroup
            {...control}
            multiple
            variant="outline"
            size="sm"
            disabled={disabled}
            className="flex-wrap @md/field-group:w-auto! @md/field-group:justify-end"
            value={DOCUMENT_LOOK_SHOWS.filter((key) => look[key])}
            onValueChange={(values) => {
              const next = { ...look }
              for (const key of DOCUMENT_LOOK_SHOWS)
                next[key] = (values as string[]).includes(key)
              onChange(next)
            }}
          >
            {DOCUMENT_LOOK_SHOWS.map((key) => (
              <ToggleGroupItem key={key} value={key}>
                {/* The tick's room stays when it is off, so the chip keeps its width. */}
                <HugeiconsIcon
                  icon={Tick02Icon}
                  aria-hidden="true"
                  className={look[key] ? undefined : "invisible"}
                />
                {t(`settings.documents.look.${key}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </SettingsRow>
    </>
  )
}
