import { useId, useState } from "react"

import { InlineField } from "@/components/inline-field"
import { StatusDot } from "@/components/register-cells"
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

/** The word for a record that is not active, and the step that makes it so. */
const INACTIVE_STEP = {
  Archived: "Archive",
  Inactive: "Deactivate",
} as const

/**
 * A record's Status row: Active or Archived, chosen in place by people
 * allowed to archive, read only for everyone else. Choosing Archived asks
 * once first ("Archive Galaxy S24?" and what that does), or hands over to
 * the record's own archive steps (`onArchive`, such as a customer's audited
 * reason). Active saves at once, as a restore. Records the catalog calls
 * Inactive (brands, services) keep that word with `inactiveLabel`.
 */
export function RecordStatusField({
  id,
  active,
  canEdit,
  name,
  archiveEffect,
  onChange,
  onArchive,
  inactiveLabel = "Archived",
  half = false,
  third = false,
}: {
  /** The field's control, for the record's own archive steps to return to. */
  id?: string
  active: boolean
  canEdit: boolean
  /** The record's name, in the question before archiving. */
  name: string
  /** What archiving does to this record, for the question; not asked with `onArchive`. */
  archiveEffect?: string
  /** Saves the new state, true for Active; a failure shows on the row. */
  onChange: (active: boolean) => Promise<unknown>
  /** Opens the record's own archive steps instead of the question. */
  onArchive?: () => void
  inactiveLabel?: keyof typeof INACTIVE_STEP
  half?: boolean
  third?: boolean
}) {
  // The answer to the open "Archive …?" question, while it is open.
  const step = INACTIVE_STEP[inactiveLabel]
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const [question, setQuestion] = useState<{
    answer: (confirmed: boolean) => void
  } | null>(null)
  const answer = (confirmed: boolean) => {
    question?.answer(confirmed)
    setQuestion(null)
  }
  return (
    <>
      <InlineField
        id={fieldId}
        label="Status"
        value={active ? "active" : "archived"}
        display={
          <StatusDot tone={active ? "success" : "muted"}>
            {active ? "Active" : inactiveLabel}
          </StatusDot>
        }
        editor={{
          kind: "select",
          options: [
            { value: "active", label: "Active" },
            { value: "archived", label: inactiveLabel },
          ],
        }}
        canEdit={canEdit}
        half={half}
        third={third}
        confirm={(value) => {
          if (value !== "archived") return true
          if (onArchive) {
            onArchive()
            return false
          }
          return new Promise<boolean>((resolve) =>
            setQuestion({ answer: resolve })
          )
        }}
        onSave={(value) => onChange(value === "active")}
      />
      <AlertDialog
        open={question !== null}
        onOpenChange={(next) => {
          if (!next) answer(false)
        }}
      >
        <AlertDialogContent
          size="sm"
          finalFocus={() => document.getElementById(fieldId) ?? true}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {step} <bdi>{name}</bdi>?
            </AlertDialogTitle>
            <AlertDialogDescription>{archiveEffect}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep active</AlertDialogCancel>
            <AlertDialogAction onClick={() => answer(true)}>
              {step}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
