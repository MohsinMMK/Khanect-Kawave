import { useState, type ComponentProps } from "react"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import type { LeaveGuard } from "@/hooks/use-leave-guard"
import { useT } from "@/lib/i18n/i18n"

/** The question's own words, where nothing is being edited. */
export type LeaveWords = { title: string; stay: string; leave: string }

/**
 * The question a sheet or page asks before dropping unsaved changes: Keep
 * editing (focused, and what Escape does) or Discard. A closing sheet
 * (`FormSheet`) and a blocked in-app navigation (`LeaveGuardDialog`) share it,
 * so both ask the same question with the same buttons.
 */
export function DiscardChangesDialog({
  open,
  onKeepEditing,
  onDiscard,
  description,
  words,
  finalFocus,
}: {
  open: boolean
  onKeepEditing: () => void
  onDiscard: () => void
  description: string
  words?: LeaveWords
  /** Where the keyboard goes once the question closes. */
  finalFocus?: ComponentProps<typeof AlertDialogContent>["finalFocus"]
}) {
  const t = useT()
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onKeepEditing()
      }}
    >
      <AlertDialogContent size="sm" finalFocus={finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {words?.title ?? t("shell.discard.title")}
          </AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>
            {words?.stay ?? t("shell.discard.keepEditing")}
          </AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="outline"
            onClick={onDiscard}
          >
            {words?.leave ?? t("shell.discard.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** The element, unless it left the page or was only the page itself. */
function focusable(element: Element | null): HTMLElement | null {
  return element instanceof HTMLElement &&
    element.isConnected &&
    element !== document.body
    ? element
    : null
}

/** The sheet or side peek on top, which takes the keyboard as a whole. */
function openSheet(): HTMLElement | null {
  const sheets = document.querySelectorAll<HTMLElement>(
    '[role="dialog"]:not([inert]), [data-slot="database-peek"]:not([inert])'
  )
  return sheets[sheets.length - 1] ?? null
}

/**
 * Confirmation shown when `useLeaveGuard` blocks an in-app navigation. It
 * asks the same question with the same buttons as a sheet closing over
 * unsaved changes (`FormSheet`). Keep editing puts the keyboard back where it
 * was when the move was blocked, or in the open sheet when that is gone (a
 * command palette's search).
 */
export function LeaveGuardDialog({
  guard,
  description,
  words,
}: {
  guard: LeaveGuard
  description?: string
  words?: LeaveWords
}) {
  const t = useT()
  // Read while the question is first drawn, before it takes the focus.
  const [from, setFrom] = useState<Element | null>(null)
  const [asked, setAsked] = useState(false)
  // Discard leaves the focus to the page it opens.
  const [leaving, setLeaving] = useState(false)
  if (guard.blocked !== asked) {
    setAsked(guard.blocked)
    if (guard.blocked) {
      setFrom(document.activeElement)
      setLeaving(false)
    }
  }
  return (
    <DiscardChangesDialog
      open={guard.blocked}
      onKeepEditing={guard.stay}
      onDiscard={() => {
        setLeaving(true)
        guard.leave()
      }}
      finalFocus={
        leaving ? undefined : () => focusable(from) ?? openSheet() ?? true
      }
      description={description ?? t("shell.discard.leaveDescription")}
      words={words}
    />
  )
}
