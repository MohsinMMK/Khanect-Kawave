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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Kbd, KbdGroup } from "@/components/ui/kbd"

/** The Sell page's keyboard shortcuts, opened with ? or from the help menu. */
export function SellShortcutsDialog({
  open,
  onOpenChange,
  tableService,
  canComplete,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Table service holds a sale by sending it to the kitchen. */
  tableService: boolean
  canComplete: boolean
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Sale keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Shortcuts pause while editing a field or using another dialog.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-3">
          {[
            // Payment and its fields come with completing sales.
            ...(canComplete
              ? [
                  ["P", "Go to payment"],
                  ["Enter", "Complete sale"],
                  ["C", "Focus customer"],
                  ["D", "Focus discount"],
                ]
              : []),
            ["H", tableService ? "Send to kitchen" : "Hold sale"],
            ["N", "New sale (outside this panel)"],
          ].map(([key, label]) => (
            <li
              key={key}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span>{label}</span>
              <KbdGroup>
                <Kbd>Alt</Kbd>
                <Kbd>{key}</Kbd>
              </KbdGroup>
            </li>
          ))}
          <li className="flex items-center justify-between gap-2">
            <span>Show shortcuts</span>
            <Kbd>?</Kbd>
          </li>
        </ul>
      </DialogContent>
    </Dialog>
  )
}

/** Asks before clearing an unsold sale draft. */
export function SellDiscardDialog({
  open,
  onOpenChange,
  pending,
  onDiscard,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** A sale action is still running, so the draft cannot be cleared yet. */
  pending: boolean
  onDiscard: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Discard this sale draft?</AlertDialogTitle>
          <AlertDialogDescription>
            Clear the items, customer and payment details. Nothing has been
            sold.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={onDiscard}>
            Discard draft
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Asks before a held sale replaces the sale on screen. */
export function SellResumeDialog({
  open,
  table,
  onCancel,
  pending,
  onReplace,
}: {
  open: boolean
  /** Starts an order at this table instead of opening a held sale. */
  table: string | null
  onCancel: () => void
  /** A sale action is still running, so the held sale cannot open yet. */
  pending: boolean
  onReplace: () => void
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Replace the current sale?</AlertDialogTitle>
          <AlertDialogDescription>
            {table
              ? "The items and payment on screen will be cleared. "
              : "The items and payment on screen will be replaced by the held sale. "}
            Nothing is sold yet.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep current sale</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={onReplace}>
            {table ? "Start a new order" : "Replace and resume"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
