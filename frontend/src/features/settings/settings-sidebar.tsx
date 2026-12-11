import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"

export function SidebarSettingsSection() {
  const t = useT()
  return (
    <SectionHeader section="sidebar" title={t("settings.section.sidebar")} />
  )
}
