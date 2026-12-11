import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"

export function RolesSection() {
  const t = useT()
  return <SectionHeader section="roles" title={t("settings.section.roles")} />
}
