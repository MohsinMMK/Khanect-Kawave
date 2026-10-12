import { WorkspaceToolbar } from "@/components/workspace-toolbar"

/**
 * Title-only page header: the shared `WorkspaceToolbar` with no slots. Pages
 * that gain search, filters, a view switch or actions use `WorkspaceToolbar`
 * directly.
 */
export function SimpleWorkspaceHeader({ title }: { title: string }) {
  return <WorkspaceToolbar title={title} />
}
