import { createFileRoute } from "@tanstack/react-router"
import { ComputerCheckIcon } from "@hugeicons/core-free-icons"

import { ApiStatus } from "@/components/api-status"
import { CheckForm } from "@/components/check-form"
import { Separator } from "@/components/ui/separator"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"

export const Route = createFileRoute("/_app/check")({
  component: CheckPage,
})

/**
 * `/check`: the technical checks page. It has no sidebar entry, so its
 * header icon names the task; it has no views, search or primary action.
 */
function CheckPage() {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title="Technical checks"
        titleIcon={ComputerCheckIcon}
      />
      <CheckForm />
      <Separator />
      <ApiStatus />
    </div>
  )
}
