import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"

/** Compact movement, standard session, and expanded device detail heights. */
export type ReadOnlyDetailDrawerHeight = "compact" | "standard" | "expanded"

const drawerSizeByHeight = {
  compact: "short",
  standard: "medium",
  expanded: "tall",
} as const satisfies Record<ReadOnlyDetailDrawerHeight, string>

type ReadOnlyDetailDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  closeLabel: string
  height: ReadOnlyDetailDrawerHeight
  children: ReactNode
}

export function ReadOnlyDetailDrawer({
  open,
  onOpenChange,
  title,
  description,
  closeLabel,
  height,
  children,
}: ReadOnlyDetailDrawerProps) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange} showSwipeHandle>
      <DrawerContent
        data-detail-height={height}
        size={drawerSizeByHeight[height]}
        className="min-h-0 w-full"
      >
        <DrawerHeader variant="read-only-detail">
          <div>
            <DrawerTitle variant="read-only-detail">{title}</DrawerTitle>
            <DrawerDescription className="sr-only">
              {description}
            </DrawerDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={closeLabel}
            onClick={() => onOpenChange(false)}
          >
            <HugeiconsIcon
              icon={Cancel01Icon}
              size={18}
              strokeWidth={1.8}
              aria-hidden="true"
            />
          </Button>
        </DrawerHeader>
        <div
          data-slot="read-only-detail-body"
          className="flex min-h-0 flex-1 flex-col"
        >
          {children}
        </div>
      </DrawerContent>
    </Drawer>
  )
}
