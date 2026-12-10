import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import { useT } from "@/lib/i18n/i18n"
import type { StarterOffer, StarterPart } from "@/lib/types"

import { STARTER_LABELS } from "./starter-choice"

/** What the chosen shop type starts with; the owner keeps or skips each. */
export function StarterFields({
  offers,
  skipped,
  disabled,
  onSkippedChange,
}: {
  offers: readonly StarterOffer[]
  skipped: readonly StarterPart[]
  disabled: boolean
  onSkippedChange: (skipped: StarterPart[]) => void
}) {
  const t = useT()
  if (offers.length === 0) return null
  return (
    <FieldSet>
      <FieldLegend variant="label">{t("settings.starter.title")}</FieldLegend>
      <FieldDescription>{t("settings.starter.help")}</FieldDescription>
      <FieldGroup density="form-compact">
        {offers.map(({ part, names }) => {
          const id = `onboarding-starter-${part}`
          return (
            <Field
              key={part}
              orientation="horizontal"
              data-disabled={disabled ? true : undefined}
            >
              <FieldContent>
                <FieldLabel htmlFor={id}>{t(STARTER_LABELS[part])}</FieldLabel>
                <FieldDescription>
                  {part === "tables"
                    ? t("settings.starter.tableRange", {
                        first: names[0] ?? "",
                        last: names.at(-1) ?? "",
                      })
                    : names.join(", ")}
                </FieldDescription>
              </FieldContent>
              <Switch
                id={id}
                size="sm"
                checked={!skipped.includes(part)}
                disabled={disabled}
                onCheckedChange={(keep) =>
                  onSkippedChange(
                    keep
                      ? skipped.filter((other) => other !== part)
                      : [...skipped, part]
                  )
                }
              />
            </Field>
          )
        })}
      </FieldGroup>
    </FieldSet>
  )
}
