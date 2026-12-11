import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"

export function TrashSection() {
  const t = useT()
  return <SectionHeader section="trash" title={t("settings.section.trash")} />
}
