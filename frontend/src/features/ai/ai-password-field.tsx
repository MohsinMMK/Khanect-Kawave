import { useState, type Ref } from "react"

import { AccountPasswordInput } from "@/components/account-fields"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { useT } from "@/lib/i18n/i18n"

/** The current password, asked before a change of who pays or of the key. */
export function AiPasswordField({
  ref,
  id,
  value,
  onChange,
  missing,
  disabled,
}: {
  ref?: Ref<HTMLInputElement>
  id: string
  value: string
  onChange: (password: string) => void
  /** It was left empty. */
  missing: boolean
  disabled: boolean
}) {
  const t = useT()
  const [visible, setVisible] = useState(false)
  return (
    <Field data-invalid={missing}>
      <FieldLabel htmlFor={id}>{t("settings.ai.password")}</FieldLabel>
      <AccountPasswordInput
        ref={ref}
        id={id}
        autoComplete="current-password"
        value={value}
        disabled={disabled}
        visible={visible}
        onVisibilityChange={setVisible}
        aria-invalid={missing || undefined}
        aria-describedby={missing ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldError id={`${id}-error`}>
        {missing
          ? t("settings.profile.passwordDialog.currentRequired")
          : undefined}
      </FieldError>
    </Field>
  )
}
