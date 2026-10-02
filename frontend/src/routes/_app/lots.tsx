import { createFileRoute } from "@tanstack/react-router"

import { LotsWorkspace } from "@/features/inventory/lots-workspace"

export const Route = createFileRoute("/_app/lots")({
  component: LotsWorkspace,
})
