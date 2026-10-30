import { Fragment, useId } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowDown01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  orderDocumentActionGroups,
  type DocumentAction,
  type DocumentActionGroup,
} from "@/lib/document-actions"

export type { DocumentAction, DocumentActionGroup }

/**
 * One document action as a menu item: its icon and label, or, when it is
 * unavailable, the label with its reason under it. Shared by the Actions menu
 * and a record sheet's More menu.
 */
export function DocumentActionItem({ action }: { action: DocumentAction }) {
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
      {action.icon ? (
        <HugeiconsIcon
          icon={action.icon}
          aria-hidden="true"
          // With a reason under the label, the icon stays beside the label.
          className={disabled ? "mt-0.5 self-start" : undefined}
        />
      ) : null}
      {disabled ? (
        <span className="flex min-w-0 flex-col gap-0.5">
          <span>{action.label}</span>
          <span id={reasonId} className="text-xs font-normal text-wrap">
            {action.disabledReason}
          </span>
        </span>
      ) : (
        action.label
      )}
    </DropdownMenuItem>
  )
}

/**
 * One Actions menu for a document header. Unavailable actions stay listed
 * with their reason as visible text (also linked with aria-describedby), and
 * destructive actions come last.
 */
export function DocumentActionsMenu({
  label = "Actions",
  groups,
  disabled = false,
  compactOnPhone = false,
}: {
  label?: string
  groups: readonly DocumentActionGroup[]
  disabled?: boolean
  /**
   * Below 640px show a labelled three-dot icon instead of the text trigger,
   * leaving room for a record number in a single-row phone header.
   */
  compactOnPhone?: boolean
}) {
  const ordered = orderDocumentActionGroups(groups)
  if (!ordered.length) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={<Button type="button" variant="outline" size="header-action" />}
      >
        {compactOnPhone ? (
          <>
            <HugeiconsIcon
              icon={MoreHorizontalIcon}
              aria-hidden="true"
              className="sm:hidden"
            />
            <span className="max-sm:sr-only">{label}</span>
            <HugeiconsIcon
              icon={ArrowDown01Icon}
              data-icon="inline-end"
              aria-hidden="true"
              className="max-sm:hidden"
            />
          </>
        ) : (
          <>
            {label}
            <HugeiconsIcon
              icon={ArrowDown01Icon}
              data-icon="inline-end"
              aria-hidden="true"
            />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        {ordered.map((group, index) => (
          <Fragment key={group.id}>
            {index > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuGroup>
              {group.label ? (
                <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
              ) : null}
              {group.actions.map((action) => (
                <DocumentActionItem key={action.id} action={action} />
              ))}
            </DropdownMenuGroup>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
