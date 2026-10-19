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
    <AlertDialog
      open={guard.blocked}
      onOpenChange={(open) => {
        if (!open) guard.stay()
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
            onClick={guard.leave}
          >
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
