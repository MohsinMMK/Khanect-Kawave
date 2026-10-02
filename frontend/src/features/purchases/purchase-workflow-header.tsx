import { WorkspaceHeader, WorkspaceTitle } from "@/components/workspace-heading"
import { ArrowLeft02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactNode } from "react"

import { SidebarTrigger } from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"

/** Keeps purchasing tasks identifiable when the register is out of view. */
export function PurchaseWorkflowHeader({
  title,
  description,
  backLabel,
  onBack,
  compact = false,
  actions,
}: {
  title: string
  description: string
  backLabel: string
  onBack: () => void
  compact?: boolean
  actions?: ReactNode
}) {
  if (compact) {
    return (
      <WorkspaceHeader>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onBack}
          aria-label={backLabel}
        >
          <HugeiconsIcon
            icon={ArrowLeft02Icon}
            aria-hidden="true"
            className="rtl:rotate-180"
          />
        </Button>
        <div className="min-w-0 flex-1">
          <WorkspaceTitle compact>{title}</WorkspaceTitle>
        </div>
        {actions}
      </WorkspaceHeader>
    )
  }
  return (
    <WorkspaceHeader>
      <SidebarTrigger className="relative z-10 size-11 shrink-0 md:hidden" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <WorkspaceTitle>{title}</WorkspaceTitle>
        <p className="hidden max-w-prose text-sm text-muted-foreground md:block">
          {description}
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="header-action"
        onClick={onBack}
        aria-label={backLabel}
        className="relative z-10 ms-auto shrink-0 md:ms-0"
      >
        <HugeiconsIcon
          icon={ArrowLeft02Icon}
          aria-hidden="true"
          className="size-5 rtl:rotate-180"
        />
        <span className="hidden md:inline">{backLabel}</span>
      </Button>
    </WorkspaceHeader>
  )
}
