import type { ReactElement } from "react"
import type { IconSvgElement } from "@hugeicons/react"

export type DocumentAction = {
  id: string
  label: string
  /** A small icon before the label, so a long menu can be scanned by eye. */
  icon?: IconSvgElement
  /** Runs when the item is chosen. Ignored when `link` is given. */
  onSelect?: () => void
  /** Route link element, e.g. `<Link to="/documents/$documentId" params={…} />`. */
  link?: ReactElement
  /** When present the item stays visible but disabled, showing this reason. */
  disabledReason?: string
  variant?: "destructive"
}

export type DocumentActionGroup = {
  id: string
  label?: string
  actions: DocumentAction[]
}

/**
 * Orders groups for display: empty groups are dropped and destructive actions
 * move to one final group so they are always last.
 */
export function orderDocumentActionGroups(
  groups: readonly DocumentActionGroup[]
): DocumentActionGroup[] {
  const ordinary = groups
    .map((group) => ({
      ...group,
      actions: group.actions.filter(
        (action) => action.variant !== "destructive"
      ),
    }))
    .filter((group) => group.actions.length > 0)
  const destructive = groups.flatMap((group) =>
    group.actions.filter((action) => action.variant === "destructive")
  )
  return destructive.length
    ? [...ordinary, { id: "destructive", actions: destructive }]
    : ordinary
}
