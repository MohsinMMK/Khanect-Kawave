import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"

export function ActivityLogSection() {
  const t = useT()
  return (
    <SectionHeader section="activity" title={t("settings.section.activity")} />
  )
}
