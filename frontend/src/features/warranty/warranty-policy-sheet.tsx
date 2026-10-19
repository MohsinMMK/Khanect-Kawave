import { useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Agreement01Icon,
  Clock01Icon,
  Note01Icon,
  Shield01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { createWarrantyPolicy } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { useBusinessAction } from "@/lib/use-business-action"

/**
 * New warranty terms (owner or accountant only), in the record sheet's add
 * layout. Terms have no profile to open after saving (there is no single
 * terms view or update), so the sheet closes and the register shows them.
 */
export function WarrantyPolicySheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const [name, setName] = useState("")
  const [days, setDays] = useState("")
  const [text, setText] = useState("")
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const dirty = Boolean(name.trim() || days.trim() || text.trim())
  const numericDays = days.trim() ? Number(days) : null
  const problems = {
    name: name.trim() ? undefined : "Enter a name.",
    days:
      numericDays === null || (Number.isInteger(numericDays) && numericDays > 0)
        ? undefined
        : "Enter whole days, or leave it empty.",
    text: text.trim() ? undefined : "Write the coverage text.",
  }
  const valid = Object.values(problems).every((problem) => !problem)
  const shown = (problem: string | undefined) =>
    submitted ? problem : undefined
  const reset = () => {
    setName("")
    setDays("")
    setText("")
    setSubmitted(false)
    setError(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    if (!valid || pending) return
    setPending(true)
    setError(null)
    try {
      await businessAction(() =>
        createWarrantyPolicy({
          name: name.trim(),
          duration_days: numericDays,
          coverage_text: text.trim(),
        })
      )
      toast.success("Warranty terms saved.")
      void queryClient.invalidateQueries({ queryKey: keys.warranties })
      onOpenChange(false)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setPending(false)
    }
  }

  const nameProblem = shown(problems.name)
  const daysProblem = shown(problems.days)
  const textProblem = shown(problems.text)

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      onCloseComplete={reset}
      title="New warranty terms"
      headerLayout="record"
      titleLeading={
        <Avatar>
          <AvatarFallback>
            <HugeiconsIcon icon={Agreement01Icon} aria-hidden="true" />
          </AvatarFallback>
        </Avatar>
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
      dirty={dirty}
      pending={pending}
      onDiscard={reset}
      form={{ onSubmit: submit, noValidate: true }}
      footer={
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save warranty terms"}
        </Button>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Warranty terms">
          <RecordFieldRow icon={Shield01Icon} label="Name" htmlFor="wp-name">
            <Input
              id="wp-name"
              value={name}
              disabled={pending}
              autoComplete="off"
              aria-required
              aria-invalid={nameProblem ? true : undefined}
              aria-describedby={nameProblem ? "wp-name-error" : undefined}
              onChange={(event) => setName(event.target.value)}
            />
            {nameProblem ? (
              <FieldError id="wp-name-error">{nameProblem}</FieldError>
            ) : null}
          </RecordFieldRow>
          <RecordFieldRow
            icon={Clock01Icon}
            label="Duration days"
            htmlFor="wp-days"
          >
            <Input
              id="wp-days"
              inputMode="numeric"
              value={days}
              disabled={pending}
              aria-invalid={daysProblem ? true : undefined}
              aria-describedby={daysProblem ? "wp-days-error" : undefined}
              onChange={(event) => setDays(event.target.value)}
            />
            {daysProblem ? (
              <FieldError id="wp-days-error">{daysProblem}</FieldError>
            ) : null}
          </RecordFieldRow>
          <RecordFieldRow
            icon={Note01Icon}
            label="Coverage text"
            htmlFor="wp-text"
          >
            <Textarea
              id="wp-text"
              value={text}
              disabled={pending}
              aria-required
              aria-invalid={textProblem ? true : undefined}
              aria-describedby={textProblem ? "wp-text-error" : undefined}
              onChange={(event) => setText(event.target.value)}
            />
            {textProblem ? (
              <FieldError id="wp-text-error">{textProblem}</FieldError>
            ) : null}
          </RecordFieldRow>
        </RecordFieldSection>
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </RecordSections>
    </FormSheet>
  )
}
