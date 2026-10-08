import type { ReactNode } from "react"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"

export function QuotePlanningHeader({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action: ReactNode
}) {
  return (
    <CenteredWorkspaceHeader
      title={title}
      description={description}
      leading={<SidebarTrigger className="relative z-10 size-11 shrink-0" />}
      trailing={<div className="relative z-10 ms-auto shrink-0">{action}</div>}
    />
  )
}
