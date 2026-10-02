import type { ReactNode } from "react"
import { WorkspaceTitle } from "@/components/workspace-heading"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export function PageHeader({
  title,
  description,
  primaryAction,
  secondaryActions,
  level = 1,
}: {
  title: string
  description?: ReactNode
  primaryAction?: ReactNode
  secondaryActions?: { label: string; onSelect: () => void }[]
  level?: 1 | 2
}) {
  const hasToolbar = Boolean(primaryAction || secondaryActions?.length)
  const Heading = level === 1 ? WorkspaceTitle : "h2"

  return (
    <header
      data-slot="page-header"
      data-level={level}
      className="flex flex-col gap-4 md:flex-row md:flex-wrap md:items-center md:justify-between"
    >
      <div className="max-w-prose min-w-0">
        <Heading
          className={
            level === 1
              ? undefined
              : "font-heading text-xl font-semibold tracking-tight"
          }
        >
          {title}
        </Heading>
        {description ? (
          <p className="mt-2 text-sm/relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {hasToolbar ? (
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {primaryAction}
          {secondaryActions && secondaryActions.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" />}>
                More
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  {secondaryActions.map((item) => (
                    <DropdownMenuItem key={item.label} onClick={item.onSelect}>
                      {item.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      ) : null}
    </header>
  )
}
