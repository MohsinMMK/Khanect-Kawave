import { createFileRoute } from "@tanstack/react-router"

import { TransfersWorkspace } from "@/features/inventory/transfers-workspace"

export const Route = createFileRoute("/_app/transfers")({
  component: TransfersWorkspace,
})
