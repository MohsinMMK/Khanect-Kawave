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
}: {
  open: boolean
  onKeepEditing: () => void
  onDiscard: () => void
  description: string
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onKeepEditing()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>Keep editing</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="outline"
            onClick={onDiscard}
          >
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/**
 * Confirmation shown when `useLeaveGuard` blocks an in-app navigation. It
 * asks the same question with the same buttons as a sheet closing over
 * unsaved changes (`FormSheet`).
 */
export function LeaveGuardDialog({
  guard,
  description = "Your latest changes have not been saved. Leaving now discards them.",
}: {
  guard: LeaveGuard
  description?: string
}) {
  return (
    <DiscardChangesDialog
      open={guard.blocked}
      onKeepEditing={guard.stay}
      onDiscard={guard.leave}
      description={description}
    />
  )
}
