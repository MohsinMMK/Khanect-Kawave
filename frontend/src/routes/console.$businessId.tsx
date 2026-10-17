import { createFileRoute } from "@tanstack/react-router"

import { ConsoleShopDetailPage } from "@/features/console/console-shop-detail"

export const Route = createFileRoute("/console/$businessId")({
  component: ConsoleShopRoute,
})

function ConsoleShopRoute() {
  const { businessId } = Route.useParams()
  return <ConsoleShopDetailPage businessId={businessId} />
}
