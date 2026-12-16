import { AiSettings } from "@/features/ai/ai-settings"
import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"

/** Settings › AI (`docs/specs/ai.md`, Owner settings), for the owner alone. */
export function SettingsAiSection() {
  const t = useT()
  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="ai-heading"
    >
      <SectionHeader
        section="ai"
        id="ai-heading"
        title={t("settings.section.ai")}
      />
      <AiSettings />
    </section>
  )
}
