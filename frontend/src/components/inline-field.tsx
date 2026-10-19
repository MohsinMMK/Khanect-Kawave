import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Cancel01Icon,
  Delete02Icon,
  PencilEdit02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { errorMessage } from "@/components/form-utils"
import { PhoneNumberInput } from "@/components/phone-number-input"
import {
  NotAdded,
  RecordRow,
  STACKED_ROW_GRID,
} from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

/*
 * A record's detail row edited in place (the Customers standard): click the
 * value, change it, Save or Enter keeps it. Every record sheet and full page
 * uses it for its editable details.
 */

export type InlineEditor =
  | {
      kind: "text"
      type?: "text" | "tel" | "email" | "url"
      maxLength?: number
      /**
       * A code typed exactly (item code, barcode, IMEI or serial): read and
       * typed left to right on Arabic pages too, with no automatic
       * capitals, corrections or spell check.
       */
      code?: boolean
    }
  | { kind: "multiline"; maxLength?: number }
  | { kind: "select"; options: readonly { value: string; label: string }[] }
  /** Country code (Qatar unless the number says otherwise) and number. */
  | { kind: "phone" }

/** A code field keeps its characters as typed, left to right. */
const CODE_INPUT_PROPS = {
  dir: "ltr",
  autoCapitalize: "off",
  autoCorrect: "off",
  autoComplete: "off",
  spellCheck: false,
} as const

/**
 * A detail that turns into its field with one click: Save (or Enter;
 * ⌘/Ctrl+Enter in a multiline field) keeps it, Cancel (or Escape) puts the
 * value back. Without edit rights it is
 * plain text.
 */
export function InlineField({
  icon,
  label,
  value,
  display,
  addLabel,
  editor = { kind: "text" },
  canEdit,
  validate,
  confirm,
  onSave,
  actions,
  startEditing = false,
  onCancel,
  onRemove,
  onUnsavedChange,
}: {
  icon: IconSvgElement
  label: string
  /** The saved value the field starts from. */
  value: string
  /** How the saved value reads; the value itself when left out. */
  display?: ReactNode
  /** Shown in place of a blank value, for example "Add mobile". */
  addLabel: string
  editor?: InlineEditor
  canEdit: boolean
  /** A message when the value cannot be saved as typed. */
  validate?: (value: string) => string | undefined
  /**
   * Asks before a change that needs a second thought (for example removing
   * a role). Resolving false keeps the field open with the typed value.
   */
  confirm?: (value: string) => boolean | Promise<boolean>
  /** Resolving false means nothing changed: the field closes quietly. */
  onSave: (value: string) => Promise<unknown>
  /** Shortcuts beside the read value (WhatsApp, copy). */
  actions?: ReactNode
  /** Opens straight into its field, as a just-added extra mobile does. */
  startEditing?: boolean
  /** Called when editing ends without a save. */
  onCancel?: () => void
  /** Deletes the value; offered beside Save while editing (extras only). */
  onRemove?: () => Promise<unknown>
  /**
   * Told whether the open field holds a typed change not yet saved, so the
   * sheet around it can ask before closing.
   */
  onUnsavedChange?: (unsaved: boolean) => void
}) {
  const labelId = useId()
  const errorId = useId()
  const [editing, setEditing] = useState(startEditing)
  const [draft, setDraft] = useState(value)
  const [problem, setProblem] = useState<string | null>(null)
  // Leaving the field puts focus back on the value it edited, so a keyboard
  // keeps its place in the list.
  const editButton = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  useEffect(() => {
    if (editing || !refocus.current) return
    refocus.current = false
    editButton.current?.focus()
  }, [editing])
  function stopEditing() {
    refocus.current = true
    setEditing(false)
  }
  const unsaved = editing && draft.trim() !== value.trim()
  const reportUnsaved = useRef(onUnsavedChange)
  useEffect(() => {
    reportUnsaved.current = onUnsavedChange
  })
  useEffect(() => {
    reportUnsaved.current?.(unsaved)
  }, [unsaved])
  useEffect(() => () => reportUnsaved.current?.(false), [])
  const save = useMutation({
    mutationFn: (next: string) => onSave(next),
    onSuccess: (result) => {
      stopEditing()
      if (result !== false) toast.success(`${label} saved.`)
    },
  })
  const remove = useMutation({
    mutationFn: () => (onRemove ? onRemove() : Promise.resolve()),
    onSuccess: () => {
      stopEditing()
      toast.success(`${label} removed.`)
    },
  })
  const pending = save.isPending || remove.isPending
  // The field is disabled while it saves, which drops focus; when the save or
  // remove fails, put the person back in the field to fix it or try again,
  // unless they have already moved on to something else on the page.
  const editorForm = useRef<HTMLFormElement>(null)
  const failed = save.isError || remove.isError
  useEffect(() => {
    if (!editing || !failed) return
    const active = document.activeElement
    if (
      active &&
      active !== document.body &&
      !editorForm.current?.contains(active)
    )
      return
    const fields =
      editorForm.current?.querySelectorAll<HTMLElement>("[aria-labelledby]")
    Array.from(fields ?? [])
      .find((field) => field.getAttribute("aria-labelledby") === labelId)
      ?.focus()
  }, [editing, failed, labelId])

  function start() {
    setDraft(value)
    setProblem(null)
    save.reset()
    remove.reset()
    setEditing(true)
  }

  function cancel() {
    stopEditing()
    setProblem(null)
    save.reset()
    remove.reset()
    onCancel?.()
  }

  // A second Enter while the confirm question is open must not save twice.
  const confirming = useRef(false)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || confirming.current) return
    if (draft.trim() === value.trim()) {
      // A blank field kept blank still says what it needs (for example a
      // unit when the shop has none yet) instead of closing silently.
      const issue = draft.trim() ? undefined : validate?.(draft)
      if (issue) {
        setProblem(issue)
        return
      }
      cancel()
      return
    }
    const issue = validate?.(draft)
    if (issue) {
      setProblem(issue)
      return
    }
    setProblem(null)
    if (!confirm) {
      save.mutate(draft)
      return
    }
    const next = draft
    confirming.current = true
    void Promise.resolve(confirm(next))
      .then((confirmed) => {
        if (confirmed) save.mutate(next)
      })
      .finally(() => {
        confirming.current = false
      })
  }

  // Escape anywhere in the form (the field, Save, Cancel, Remove) leaves the
  // field without closing the sheet around it. While a save or remove is in
  // flight it waits, so the result (or its error) still shows. In a
  // multiline field Enter adds a line, so ⌘/Ctrl+Enter saves instead.
  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.nativeEvent.isComposing &&
      event.target instanceof HTMLTextAreaElement
    ) {
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.requestSubmit()
      return
    }
    if (event.key !== "Escape") return
    event.preventDefault()
    event.stopPropagation()
    if (pending) return
    cancel()
  }

  const failure =
    problem ??
    (save.error
      ? errorMessage(save.error)
      : remove.error
        ? errorMessage(remove.error)
        : null)
  const blank = !value.trim()
  const code = editor.kind === "text" && editor.code === true
  const shown = blank
    ? null
    : (display ?? (code ? <bdi dir="ltr">{value}</bdi> : value))

  if (editing) {
    const fieldProps = {
      "aria-labelledby": labelId,
      "aria-invalid": failure ? true : undefined,
      "aria-describedby": failure ? errorId : undefined,
      disabled: pending,
      autoFocus: true,
    }
    // The field takes the value's place in the same row, with Save and Cancel
    // (and Remove for an extra) as icons beside it, so the row keeps its
    // height and shape. A narrow column (phones) puts the field under its
    // label even in a one-line section, so the number has room to type.
    return (
      <div className={STACKED_ROW_GRID}>
        <dt
          id={labelId}
          className="flex min-w-0 items-center gap-2 text-foreground/70 @sm:h-9"
        >
          <HugeiconsIcon icon={icon} aria-hidden="true" className="shrink-0" />
          <span className="truncate">{label}</span>
        </dt>
        <dd className="min-w-0">
          <form
            ref={editorForm}
            className="flex min-w-0 items-start gap-1"
            onSubmit={submit}
            onKeyDown={onKeyDown}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              {editor.kind === "multiline" ? (
                <Textarea
                  {...fieldProps}
                  aria-keyshortcuts="Meta+Enter Control+Enter"
                  dir="auto"
                  value={draft}
                  maxLength={editor.maxLength}
                  onChange={(event) => setDraft(event.target.value)}
                />
              ) : editor.kind === "phone" ? (
                <PhoneNumberInput
                  {...fieldProps}
                  value={draft}
                  maxLength={28}
                  onChange={setDraft}
                />
              ) : editor.kind === "select" ? (
                <NativeSelect
                  {...fieldProps}
                  className="w-full"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                >
                  {draft === "" &&
                  !editor.options.some((option) => option.value === "") ? (
                    // A blank saved value starts on a prompt, not the first option.
                    <NativeSelectOption value="" disabled>
                      Choose
                    </NativeSelectOption>
                  ) : null}
                  {editor.options.map((option) => (
                    <NativeSelectOption key={option.value} value={option.value}>
                      {option.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ) : (
                <Input
                  {...fieldProps}
                  {...(editor.code ? CODE_INPUT_PROPS : { dir: "auto" })}
                  type={editor.type ?? "text"}
                  value={draft}
                  maxLength={editor.maxLength}
                  onChange={(event) => setDraft(event.target.value)}
                />
              )}
              {failure ? <FieldError id={errorId}>{failure}</FieldError> : null}
            </div>
            <Button
              type="submit"
              variant="ghost"
              size="icon"
              aria-label={
                save.isPending ? "Saving" : `Save ${label.toLowerCase()}`
              }
              disabled={pending}
            >
              {save.isPending ? (
                <Spinner aria-hidden="true" />
              ) : (
                <HugeiconsIcon icon={Tick02Icon} aria-hidden="true" />
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Cancel"
              disabled={pending}
              onClick={cancel}
            >
              <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
            </Button>
            {onRemove ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={
                  remove.isPending
                    ? "Removing"
                    : `Remove ${label.toLowerCase()}`
                }
                disabled={pending}
                onClick={() => remove.mutate()}
              >
                {remove.isPending ? (
                  <Spinner aria-hidden="true" />
                ) : (
                  <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                )}
              </Button>
            ) : null}
          </form>
        </dd>
      </div>
    )
  }

  return (
    <RecordRow icon={icon} label={label} actions={blank ? null : actions}>
      {canEdit ? (
        <Button
          ref={editButton}
          type="button"
          variant="inline-edit-start"
          size="inline-edit-start"
          onClick={start}
        >
          {/* Read as "Edit mobile, 5555 1234", so the value is heard too. */}
          {blank ? null : (
            <span className="sr-only">Edit {label.toLowerCase()}, </span>
          )}
          <span className={blank ? "min-w-0 text-muted-foreground" : "min-w-0"}>
            {shown ?? addLabel}
          </span>
          <HugeiconsIcon
            icon={PencilEdit02Icon}
            aria-hidden="true"
            data-icon="inline-end"
            className="text-muted-foreground"
          />
        </Button>
      ) : (
        (shown ?? <NotAdded />)
      )}
    </RecordRow>
  )
}
