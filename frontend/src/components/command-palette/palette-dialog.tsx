import type { ComponentProps, ReactNode } from "react"

import { Command, CommandInput, CommandList } from "@/components/ui/command"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * The search dialog both the shop palette and the Console's search draw: a
 * hidden title and note for screen readers, one input, the result list, and
 * an optional footer (the shop palette's key hints). Callers bring the
 * groups, so the Console feeds its pages and shops through the same frame.
 */
export function PaletteDialog({
  open,
  onOpenChange,
  title,
  note,
  placeholder,
  query,
  onQueryChange,
  finalFocus,
  footer,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  note: string
  placeholder: string
  query: string
  onQueryChange: (query: string) => void
  finalFocus?: ComponentProps<typeof DialogContent>["finalFocus"]
  footer?: ReactNode
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        variant="command"
        showCloseButton={false}
        finalFocus={finalFocus}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{note}</DialogDescription>
        </DialogHeader>
        <Command label={title} shouldFilter={false} loop>
          <CommandInput
            // Automatic direction keeps English placeholders readable in RTL.
            dir="auto"
            value={query}
            onValueChange={onQueryChange}
            placeholder={placeholder}
          />
          <CommandList>{children}</CommandList>
          {footer}
        </Command>
      </DialogContent>
    </Dialog>
  )
}
