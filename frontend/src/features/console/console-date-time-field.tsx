import type { ComponentProps } from "react"
import { DateTimePickerField } from "@/components/date-time-picker-field"
import { useT } from "@/lib/i18n/i18n"

/** The shared date and time field with its own words in the Console's language. */
export function ConsoleDateTimeField(
  props: ComponentProps<typeof DateTimePickerField>
) {
  const t = useT()
  return (
    <DateTimePickerField
      placeholder={t("console.dateTime.placeholder")}
      timeLabel={t("console.dateTime.time", { field: props.label })}
      clearLabel={t("console.dateTime.clear")}
      {...props}
    />
  )
}
