import { Fragment } from "react"

import { DocumentActionItem } from "@/components/document-actions-menu"
import {
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import {
  orderDocumentActionGroups,
  type DocumentActionGroup,
} from "@/lib/document-actions"

/**
 * A register's document actions inside a record sheet's More menu, in the
 * same order and with the same visible reasons as the Actions menu.
 */
export function DocumentActionMenuGroups({
  groups,
}: {
  groups: readonly DocumentActionGroup[]
}) {
  const ordered = orderDocumentActionGroups(groups)
  return ordered.map((group) => (
    <Fragment key={group.id}>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        {group.label ? (
          <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
        ) : null}
        {group.actions.map((action) => (
          <DocumentActionItem key={action.id} action={action} />
        ))}
      </DropdownMenuGroup>
    </Fragment>
  ))
}
