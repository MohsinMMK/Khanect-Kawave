import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * A draft saved elsewhere since this editor loaded it: keep the local edits
 * on top of the newer version, or drop them for the saved one. Shared by the
 * invoice and quote editors.
 */
export function DraftConflictDialog({
  open,
  onClose,
  onResolve,
}: {
  open: boolean
  onClose: () => void
  /** True keeps the local edits on top of the reloaded draft. */
  onResolve: (keepMine: boolean) => void
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>This draft changed elsewhere</DialogTitle>
          <DialogDescription>
            Someone saved a newer version. Reload it and keep your edits on top,
            or discard your edits and use the saved version.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onResolve(false)}>
            Discard mine
          </Button>
          <Button onClick={() => onResolve(true)}>
            Reload and keep my edits
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
