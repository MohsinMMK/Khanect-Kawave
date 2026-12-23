import { useId, useState, type ComponentProps } from "react"

import { InlineField } from "@/components/inline-field"
import {
  DatabaseSelectCell,
  DatabaseStatusChip,
} from "@/components/database/database-cells"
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
 * The "Archive …?" question both Status controls ask before archiving:
 * `ask` opens it and settles true when the step is confirmed, and `dialog`
 * renders it.
 */
function useArchiveQuestion() {
  const [question, setQuestion] = useState<{
    answer: (confirmed: boolean) => void
  } | null>(null)
  const answer = (confirmed: boolean) => {
    question?.answer(confirmed)
    setQuestion(null)
  }
  const ask = () =>
    new Promise<boolean>((resolve) => setQuestion({ answer: resolve }))
  const dialog = ({
    name,
    inactiveLabel,
    archiveEffect,
    finalFocus,
  }: {
    name: string
    inactiveLabel: keyof typeof INACTIVE_STEP
    archiveEffect?: string
    finalFocus?: ComponentProps<typeof AlertDialogContent>["finalFocus"]
  }) => {
    const step = INACTIVE_STEP[inactiveLabel]
    return (
      <AlertDialog
        open={question !== null}
        onOpenChange={(next) => {
          if (!next) answer(false)
        }}
      >
        <AlertDialogContent size="sm" finalFocus={finalFocus}>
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
    )
  }
  return { ask, dialog }
}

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
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const archiveQuestion = useArchiveQuestion()
  return (
    <>
      <InlineField
        id={fieldId}
        label="Status"
        value={active ? "active" : "archived"}
        display={
          <DatabaseStatusChip tone={active ? "success" : "muted"}>
            {active ? "Active" : inactiveLabel}
          </DatabaseStatusChip>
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
          return archiveQuestion.ask()
        }}
        onSave={(value) => onChange(value === "active")}
      />
      {archiveQuestion.dialog({
        name,
        inactiveLabel,
        archiveEffect,
        finalFocus: () => document.getElementById(fieldId) ?? true,
      })}
    </>
  )
}

/**
 * The same Status choice as a shared database cell, for a record's
 * property list (`DatabaseProperties`): the chip reads as text until it is
 * pressed, then offers Active or Archived, asking once before archiving.
 */
export function RecordStatusCell({
  active,
  canEdit,
  name,
  archiveEffect,
  onChange,
  inactiveLabel = "Archived",
  wrapped = false,
}: {
  active: boolean
  canEdit: boolean
  name: string
  archiveEffect?: string
  onChange: (active: boolean) => Promise<unknown>
  inactiveLabel?: keyof typeof INACTIVE_STEP
  wrapped?: boolean
}) {
  const archiveQuestion = useArchiveQuestion()
  return (
    <>
      <DatabaseSelectCell
        value={active ? "active" : "archived"}
        label="Status"
        wrapped={wrapped}
        closeOnChoose
        options={[
          { value: "active", label: "Active", tone: "success" },
          { value: "archived", label: inactiveLabel, tone: "secondary" },
        ]}
        onSave={
          canEdit
            ? async (value) => {
                if (value === "archived") {
                  if (!(await archiveQuestion.ask())) return
                }
                await onChange(value === "active")
              }
            : undefined
        }
      />
      {archiveQuestion.dialog({ name, inactiveLabel, archiveEffect })}
    </>
  )
}
