import type { ComponentProps, ReactNode } from "react"

import {
  Command,
  CommandDialog,
  CommandDialogPopup,
  CommandDialogPrimitive,
  CommandInput,
  CommandList,
  CommandPanel,
} from "@/components/ui/command"

/**
 * The search dialog both the shop palette and the Console's search draw: a
 * hidden title and note for screen readers, one input, the result list, and
 * an optional footer (the shop palette's key hints). Callers bring the
 * groups, so the Console feeds its pages and shops through the same frame.
 *
 * Built on coss's Command: the groups arrive already filtered, so the
 * built-in filter is off and the list shows exactly what the caller renders.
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
  finalFocus?: ComponentProps<typeof CommandDialogPopup>["finalFocus"]
  footer?: ReactNode
  children: ReactNode
}) {
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandDialogPopup finalFocus={finalFocus}>
        <CommandDialogPrimitive.Title className="sr-only">
          {title}
        </CommandDialogPrimitive.Title>
        <CommandDialogPrimitive.Description className="sr-only">
          {note}
        </CommandDialogPrimitive.Description>
        <Command
          aria-label={title}
          filter={null}
          value={query}
          onValueChange={onQueryChange}
        >
          <CommandInput
            // Automatic direction keeps English placeholders readable in RTL.
            dir="auto"
            placeholder={placeholder}
          />
          <CommandPanel>
            <CommandList>{children}</CommandList>
          </CommandPanel>
          {footer}
        </Command>
      </CommandDialogPopup>
    </CommandDialog>
  )
}
