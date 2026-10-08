import { createFileRoute } from "@tanstack/react-router"

import { SettingsWorkspace } from "@/features/settings/settings-workspace"
import { HomePage } from "@/features/home/home-page"
import type { SettingsSection } from "@/features/settings/settings-model"
import { prefetchSettings } from "@/lib/prefetch"

const SETTINGS_SECTIONS: ReadonlySet<SettingsSection> = new Set([
  "shop",
  "locations",
  "warranty",
  "documents",
  "team",
  "system",
  "appearance",
  "devices",
  "capabilities",
  "readiness",
])

export const Route = createFileRoute("/_app/settings")({
  loader: ({ context }) => prefetchSettings(context.queryClient),
  validateSearch: (
    search: Record<string, unknown>
  ): { section?: SettingsSection } => ({
    section:
      typeof search.section === "string" &&
      SETTINGS_SECTIONS.has(search.section as SettingsSection)
        ? (search.section as SettingsSection)
        : undefined,
  }),
  component: SettingsRoute,
})

function SettingsRoute() {
  const { section } = Route.useSearch()
  return (
    <>
      <HomePage />
      <SettingsWorkspace initialSection={section} />
    </>
  )
}
