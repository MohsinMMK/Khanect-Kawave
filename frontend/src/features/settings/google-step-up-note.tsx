import { Field, FieldDescription, FieldTitle } from "@/components/ui/field"
import { useT } from "@/lib/i18n/i18n"

/** Shown where the password field would be. */
export function GoogleStepUpNote() {
  const t = useT()
  return (
    <Field>
      <FieldTitle>{t("settings.profile.stepUp.title")}</FieldTitle>
      <FieldDescription>
        {t("settings.profile.stepUp.description")}
      </FieldDescription>
    </Field>
  )
}
