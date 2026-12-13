import type { ReactNode } from "react"
import { LockIcon, SparklesIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

/**
 * The one empty state of the Agents pages. `read-only` says who can act
 * (a person the owner has not given agents to, or a page not ready yet) and
 * shows a lock; `nothing-yet` is an empty list, with a next step when the
 * person may take it. `icon` overrides the picture of the empty kind: a page
 * not ready yet passes its own, so the lock stays for missing permission.
 */
export function AgentsEmpty({
  kind,
  title,
  text,
  icon,
  action,
}: {
  kind: "read-only" | "nothing-yet"
  title: string
  text: string
  icon?: IconSvgElement
  action?: ReactNode
}) {
  return (
    <Empty kind={kind}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon
            icon={icon ?? (kind === "read-only" ? LockIcon : SparklesIcon)}
            aria-hidden="true"
          />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  )
}
