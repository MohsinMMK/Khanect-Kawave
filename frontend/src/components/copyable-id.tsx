import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"

/**
 * A support reference tucked under “Technical details”: the coss Collapsible
 * (closed by default), opened by a quiet button with a chevron.
 */
export function CopyableId({
  value,
  label = "Support reference",
  children,
}: {
  value: string
  label?: string
  children?: ReactNode
}) {
  return (
    <Collapsible>
      <CollapsibleTrigger
        render={
          <Button variant="ghost" size="sm" className="group self-start" />
        }
      >
        Technical details
        <HugeiconsIcon
          icon={ArrowDown01Icon}
          data-icon="inline-end"
          aria-hidden="true"
          className="group-aria-expanded:rotate-180"
        />
      </CollapsibleTrigger>
      {/* Stays findable with the browser's page search, which opens it. */}
      <CollapsibleContent hiddenUntilFound variant="supporting-text">
        <p className="font-mono text-xs break-all">
          <span className="font-sans text-muted-foreground">{label}: </span>
          {value}
        </p>
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}
