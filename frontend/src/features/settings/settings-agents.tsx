import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"
import { SettingsNotAvailable } from "./settings-states"

/**
 * Placeholder for Settings › Agents. The Agents lane owns this file and
 * replaces it with the real page; Settings only places it.
 */
export function SettingsAgentsSection() {
  const t = useT()
  return (
    <>
      <SectionHeader section="agents" title={t("settings.section.agents")} />
      <SettingsNotAvailable />
    </>
  )
}
