import { createFileRoute, redirect } from "@tanstack/react-router"

import { SettingsPage } from "@/features/settings/settings-page"
import { isSettingsSection } from "@/features/settings/settings-sections"
import type { SettingsSection } from "@/features/settings/settings-model"
import { prefetchSettings } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/settings/$section")({
  params: {
    // beforeLoad sends unknown names to the Settings list.
    parse: (params) => ({ section: params.section as SettingsSection }),
    stringify: (params) => ({ section: params.section }),
  },
  beforeLoad: ({ params }) => {
    if (!isSettingsSection(params.section)) {
      throw redirect({ to: "/settings", replace: true })
    }
  },
  loader: ({ context }) => prefetchSettings(context.queryClient),
  component: SettingsRoute,
})

function SettingsRoute() {
  const { section } = Route.useParams()
  return <SettingsPage section={section} />
}
