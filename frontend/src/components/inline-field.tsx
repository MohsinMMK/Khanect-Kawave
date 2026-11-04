import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Delete02Icon } from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { PhoneNumberInput } from "@/components/phone-number-input"
import { NotAdded, RecordOpenRow, RecordRow } from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

/*
 * A record's detail as a field you click into, as in Settings › Profile and
 * the add forms (owner decision, 21 Oct 2026): the label over its field,
 * always open. Leaving the field or Enter keeps a change, choosing an option
 * keeps it at once, Escape puts the saved value back. There are no edit,
 * save or cancel buttons. Every record sheet and full page uses it for its
 * editable details, so a record reads the same new or saved.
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
      /** A unit after the number, such as "days". */
      suffix?: string
    }
  | { kind: "multiline"; maxLength?: number }
  | { kind: "select"; options: readonly { value: string; label: string }[] }
  /** Country code (Qatar unless the number says otherwise) and number. */
  | { kind: "phone" }

/** The trigger of a list open in the row: the plain list or a phone code. */
const OPEN_LIST_TRIGGER = '[role="combobox"][data-popup-open]'

/** How long the saved tick stays beside the label. */
const SAVED_TICK_MS = 1600

/** A code field keeps its characters as typed, left to right. */
const CODE_INPUT_PROPS = {
  dir: "ltr",
  autoCapitalize: "off",
  autoCorrect: "off",
  autoComplete: "off",
  spellCheck: false,
} as const

/**
 * A saved detail in its field. Without edit rights it is plain text (the
 * `display` form of the value, or "Not added").
 */
export function InlineField({
  id,
  label,
  value,
  display,
  editor = { kind: "text" },
  placeholder,
  canEdit,
  validate,
  confirm,
  onSave,
  actions,
  half = false,
  third = false,
  startEditing = false,
  onCancel,
  onRemove,
  onUnsavedChange,
}: {
  /** The field's control, for a question that returns the focus to it. */
  id?: string
  label: string
  /** The saved value the field starts from. */
  value: string
  /** How the saved value reads without edit rights; the value when left out. */
  display?: ReactNode
  editor?: InlineEditor
  /**
   * What a blank field means, when that is not obvious (the shop default,
   * a map link to paste); in a list it names the blank choice.
   */
  placeholder?: string
  canEdit: boolean
  /** A message when the value cannot be saved as typed. */
  validate?: (value: string) => string | undefined
  /**
   * Asks before a change that needs a second thought (for example removing
   * a role). Resolving false puts the saved value back.
   */
  confirm?: (value: string) => boolean | Promise<boolean>
  /** Resolving false means nothing changed: the field shows the saved value. */
  onSave: (value: string) => Promise<unknown>
  /** Shortcuts beside the field (WhatsApp, copy). */
  actions?: ReactNode
  /** Takes half of a wide section, beside another half row, as in add forms. */
  half?: boolean
  /** Takes a third of a wide section, for a short fact beside two others. */
  third?: boolean
  /** Takes the focus when it appears, as a just-added extra mobile does. */
  startEditing?: boolean
  /** Called when a just-added field is left blank or Escape is pressed. */
  onCancel?: () => void
  /** Deletes the value (extras only), from a button beside the field. */
  onRemove?: () => Promise<unknown>
  /**
   * Told whether the field holds a typed change not yet saved, so the sheet
   * around it can ask before closing.
   */
  onUnsavedChange?: (unsaved: boolean) => void
}) {
  const generatedId = useId()
  const controlId = id ?? generatedId
  const errorId = useId()
  const [draft, setDraft] = useState(value)
  // The phone field keeps its own parts, so a value put back from outside
  // (Escape, a save, another tab) mounts it afresh.
  const [revision, setRevision] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [seenValue, setSeenValue] = useState(value)
  // After a save the field takes the saved value as the record returns it
  // (a formatted number, trimmed text).
  const [adoptNext, setAdoptNext] = useState(false)
  // The saved tick beside the label, for a moment after each save.
  const [justSaved, setJustSaved] = useState(false)
  useEffect(() => {
    if (!justSaved) return
    const timer = window.setTimeout(() => setJustSaved(false), SAVED_TICK_MS)
    return () => window.clearTimeout(timer)
  }, [justSaved])
  function reset(next: string) {
    setDraft(next)
    setRevision((current) => current + 1)
  }
  if (value !== seenValue) {
    setSeenValue(value)
    if (adoptNext || draft.trim() === seenValue.trim()) {
      setAdoptNext(false)
      reset(value)
    }
  }

  const save = useMutation({
    mutationFn: (next: string) => onSave(next),
    onSuccess: (result) => {
      if (result === false) {
        reset(value)
        return
      }
      setAdoptNext(true)
      setJustSaved(true)
      toast.success(`${label} saved.`)
    },
    // A list shows the saved choice again, so choosing it retries; a typed
    // value stays to be corrected.
    onError: () => {
      if (editor.kind === "select") reset(value)
    },
  })
  const remove = useMutation({
    mutationFn: () => (onRemove ? onRemove() : Promise.resolve()),
    onSuccess: () => toast.success(`${label} removed.`),
  })
  const pending = save.isPending || remove.isPending
  const changed = draft.trim() !== value.trim()
  const unsaved = changed && !pending && !adoptNext

  const reportUnsaved = useRef(onUnsavedChange)
  useEffect(() => {
    reportUnsaved.current = onUnsavedChange
  })
  useEffect(() => {
    reportUnsaved.current?.(unsaved)
  }, [unsaved])
  useEffect(() => () => reportUnsaved.current?.(false), [])

  // A second Enter while the confirm question is open must not save twice.
  const confirming = useRef(false)

  /** Keeps the typed value: from Enter, leaving the field or an option. */
  function commit(next: string, { quietBlank = false, chosen = false } = {}) {
    // Just saved: the record has not come back with it yet. A new choice
    // in a list is always a change of its own.
    if (pending || (adoptNext && !chosen) || confirming.current) return
    if (next.trim() === value.trim()) {
      // A blank field kept blank still says what it needs (for example a
      // unit when the shop has none yet) when Enter is pressed on it.
      const issue = next.trim() || quietBlank ? undefined : validate?.(next)
      setProblem(issue ?? null)
      return
    }
    const issue = validate?.(next)
    if (issue) {
      setProblem(issue)
      return
    }
    setProblem(null)
    save.reset()
    if (!confirm) {
      save.mutate(next)
      return
    }
    confirming.current = true
    void Promise.resolve(confirm(next))
      .then((confirmed) => {
        if (confirmed) save.mutate(next)
        else reset(value)
      })
      .finally(() => {
        confirming.current = false
      })
  }

  function revert() {
    reset(value)
    setProblem(null)
    save.reset()
    remove.reset()
  }

  // Leaving the row (not moving to its own shortcuts or into its own list)
  // keeps the change; a just-added row left blank goes away.
  function onRowBlur(event: FocusEvent<HTMLElement>) {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    // An open list's popup sits outside the row but is still part of it.
    if (event.currentTarget.querySelector(OPEN_LIST_TRIGGER)) return
    if (onCancel && !value.trim() && !draft.trim()) {
      onCancel()
      return
    }
    commit(draft, { quietBlank: true })
  }

  // Enter keeps the change (⌘/Ctrl+Enter in a multiline field, where Enter
  // adds a line). Escape puts the saved value back and stays in the sheet;
  // with nothing typed it is left to the sheet around the field.
  function onRowKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return
    // A list's popup sits outside the row but its keys bubble here: Escape
    // there closes the list and nothing else.
    if (
      event.target instanceof Node &&
      !event.currentTarget.contains(event.target)
    )
      return
    const multiline = event.target instanceof HTMLTextAreaElement
    if (
      event.key === "Enter" &&
      (!multiline || event.metaKey || event.ctrlKey) &&
      (event.target instanceof HTMLInputElement || multiline)
    ) {
      event.preventDefault()
      commit(draft)
      return
    }
    if (event.key !== "Escape") return
    if (onCancel && !value.trim()) {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
      return
    }
    if (!changed && !problem) return
    event.preventDefault()
    event.stopPropagation()
    if (pending) return
    revert()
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
  const blankChoice =
    editor.kind === "select"
      ? editor.options.find((option) => option.value === "")
      : undefined

  if (!canEdit) {
    const shown = blank
      ? null
      : (display ?? (code ? <bdi dir="ltr">{value}</bdi> : value))
    return (
      <RecordRow
        label={label}
        half={half}
        third={third}
        actions={blank ? null : actions}
      >
        {shown ?? <NotAdded />}
      </RecordRow>
    )
  }

  const fieldProps = {
    id: controlId,
    "aria-invalid": failure ? true : undefined,
    "aria-describedby": failure ? errorId : undefined,
    "aria-busy": pending || undefined,
    autoFocus: startEditing,
  }
  const textInputProps = {
    ...(code ? CODE_INPUT_PROPS : { dir: "auto" }),
    type: editor.kind === "text" ? (editor.type ?? "text") : "text",
    value: draft,
    placeholder,
    readOnly: pending,
    maxLength: editor.kind === "text" ? editor.maxLength : undefined,
    onChange: (event: ChangeEvent<HTMLInputElement>) =>
      change(event.target.value),
  }
  const change = (next: string) => {
    setDraft(next)
    setProblem(null)
    setAdoptNext(false)
    setJustSaved(false)
  }
  return (
    // The add forms' row: the label over the field, red when it is wrong.
    <RecordOpenRow
      label={label}
      htmlFor={controlId}
      half={half}
      third={third}
      invalid={Boolean(failure)}
      saved={justSaved}
      onBlur={onRowBlur}
      onKeyDown={onRowKeyDown}
    >
      <div className="flex min-w-0 items-center gap-1">
        <div className="min-w-0 flex-1">
          {editor.kind === "multiline" ? (
            <Textarea
              {...fieldProps}
              aria-keyshortcuts="Meta+Enter Control+Enter"
              dir="auto"
              value={draft}
              placeholder={placeholder}
              readOnly={pending}
              maxLength={editor.maxLength}
              onChange={(event) => change(event.target.value)}
            />
          ) : editor.kind === "phone" ? (
            <PhoneNumberInput
              key={revision}
              {...fieldProps}
              value={draft}
              placeholder={placeholder}
              readOnly={pending}
              maxLength={28}
              onChange={change}
            />
          ) : editor.kind === "select" ? (
            <AppSelect
              id={controlId}
              aria-invalid={failure ? true : undefined}
              aria-describedby={failure ? errorId : undefined}
              aria-busy={pending || undefined}
              // A list has no read-only look. While a choice saves, another
              // is not taken (the list shows the one saving) and the field
              // keeps focus, which `disabled` would drop.
              readOnly={pending}
              value={draft}
              // A blank choice in the list names the empty state; without
              // one, a blank saved value starts on a prompt.
              placeholder={blankChoice?.label ?? placeholder ?? "Choose"}
              clearLabel={blankChoice?.label}
              options={editor.options.filter((option) => option.value !== "")}
              onChange={(next) => {
                if (pending || confirming.current) return
                change(next)
                commit(next, { chosen: true })
              }}
            />
          ) : editor.suffix ? (
            <InputGroup>
              <InputGroupInput {...fieldProps} {...textInputProps} />
              <InputGroupAddon align="inline-end">
                <InputGroupText>{editor.suffix}</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
          ) : (
            <Input {...fieldProps} {...textInputProps} />
          )}
        </div>
        {blank ? null : actions}
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={
              remove.isPending ? "Removing" : `Remove ${label.toLowerCase()}`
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
      </div>
      {failure ? (
        <FieldError id={errorId}>{failure}</FieldError>
      ) : save.isPending ? (
        <p role="status" className="text-xs text-muted-foreground">
          Saving…
        </p>
      ) : null}
    </RecordOpenRow>
  )
}
