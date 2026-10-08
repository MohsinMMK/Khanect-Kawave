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

/** Confirmation shown when `useLeaveGuard` blocks an in-app navigation. */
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
          <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={guard.leave}>
            Leave
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
