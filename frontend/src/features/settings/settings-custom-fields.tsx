import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"

export function CustomFieldsSection() {
  const t = useT()
  return (
    <SectionHeader
      section="custom-fields"
      title={t("settings.section.customFields")}
    />
  )
}
