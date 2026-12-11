import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"

export function TagsSection() {
  const t = useT()
  return <SectionHeader section="tags" title={t("settings.section.tags")} />
}
