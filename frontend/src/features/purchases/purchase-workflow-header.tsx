import { ArrowLeft02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"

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
  return (
    <WorkspaceToolbar
      title={title}
      titleProps={compact ? { compact: true } : undefined}
      description={compact ? undefined : description}
      leading={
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
      }
      actions={actions}
    />
  )
}
