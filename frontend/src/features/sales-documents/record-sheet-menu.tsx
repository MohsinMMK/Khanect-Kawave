import { Fragment, useId } from "react"

import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import {
  orderDocumentActionGroups,
  type DocumentAction,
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
          <DocumentActionMenuItem key={action.id} action={action} />
        ))}
      </DropdownMenuGroup>
    </Fragment>
  ))
}

function DocumentActionMenuItem({ action }: { action: DocumentAction }) {
  const reasonId = useId()
  const disabled = Boolean(action.disabledReason)
  return (
    <DropdownMenuItem
      variant={action.variant ?? "default"}
      disabled={disabled}
      aria-describedby={disabled ? reasonId : undefined}
      render={!disabled && action.link ? action.link : undefined}
      onClick={!disabled && !action.link ? action.onSelect : undefined}
    >
      {disabled ? (
        <span className="flex min-w-0 flex-col gap-1">
          <span>{action.label}</span>
          <span id={reasonId} className="text-xs text-wrap">
            {action.disabledReason}
          </span>
        </span>
      ) : (
        action.label
      )}
    </DropdownMenuItem>
  )
}
