import { SimpleWorkspaceHeader } from "@/components/simple-workspace-header"
import { createFileRoute } from "@tanstack/react-router"

import { ApiStatus } from "@/components/api-status"
import { CheckForm } from "@/components/check-form"
import { Separator } from "@/components/ui/separator"

export const Route = createFileRoute("/_app/check")({
  component: CheckPage,
})

function CheckPage() {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SimpleWorkspaceHeader title="Developer checks" />
      <CheckForm />
      <Separator />
      <ApiStatus />
    </div>
  )
}
