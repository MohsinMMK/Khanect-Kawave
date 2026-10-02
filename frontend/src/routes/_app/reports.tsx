import { createFileRoute } from "@tanstack/react-router"

import { OperationalReportsWorkspace } from "@/features/reports/operational-reports-workspace"

export const Route = createFileRoute("/_app/reports")({
  component: OperationalReportsWorkspace,
})
