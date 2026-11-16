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
  const t = useT()
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onKeepEditing()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("shell.discard.title")}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>
            {t("shell.discard.keepEditing")}
          </AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="outline"
            onClick={onDiscard}
          >
            {t("shell.discard.confirm")}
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
  description,
}: {
  guard: LeaveGuard
  description?: string
}) {
  const t = useT()
  return (
    <DiscardChangesDialog
      open={guard.blocked}
      onKeepEditing={guard.stay}
      onDiscard={guard.leave}
      description={description ?? t("shell.discard.leaveDescription")}
    />
  )
}
