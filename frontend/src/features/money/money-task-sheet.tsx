import type { ComponentProps, ReactNode } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { FormSheet } from "@/components/form-sheet"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"

type FrameProps =
  | "headerLayout"
  | "titleLeading"
  | "size"
  | "contentSizing"
  | "mobileDrawerSize"
  | "mobileClosePlacement"
  | "footerDensity"

/**
 * Every money task in the record sheet frame the customer and item add
 * forms use: the task's icon and title in the record header band, one
 * page of rows, and the footer band with what saving will do beside the
 * single save button.
 */
export function MoneyTaskSheet({
  icon,
  children,
  ...props
}: Omit<ComponentProps<typeof FormSheet>, FrameProps> & {
  icon: IconSvgElement
}) {
  return (
    <FormSheet
      {...props}
      headerLayout="record"
      titleLeading={
        <Avatar>
          <AvatarFallback>
            <HugeiconsIcon icon={icon} aria-hidden="true" />
          </AvatarFallback>
        </Avatar>
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
    >
      {children}
    </FormSheet>
  )
}

/** The footer band: the consequence or total, then the task's one action. */
export function MoneyTaskFooter({
  summary,
  children,
}: {
  summary?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex w-full min-w-0 items-center justify-between gap-3">
      <span
        aria-live="polite"
        className="min-w-0 truncate text-sm text-foreground/70"
      >
        {summary}
      </span>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  )
}
