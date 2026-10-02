import { SidebarTrigger } from "@/components/ui/sidebar"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"

export function SimpleWorkspaceHeader({ title }: { title: string }) {
  return (
    <CenteredWorkspaceHeader
      title={title}
      leading={<SidebarTrigger className="size-11 shrink-0" />}
    />
  )
}
