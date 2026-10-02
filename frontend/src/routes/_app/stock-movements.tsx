import { createFileRoute } from "@tanstack/react-router"

import { StockMovementsWorkspace } from "@/features/inventory/stock-movements-workspace"

export const Route = createFileRoute("/_app/stock-movements")({
  component: StockMovementsWorkspace,
})
