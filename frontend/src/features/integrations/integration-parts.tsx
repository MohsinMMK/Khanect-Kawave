import { useId, useRef, useState, type ReactNode } from "react"
import {
  Copy01Icon,
  Delete02Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { ErrorAlert } from "@/components/query-state"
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
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { SettingsRow } from "@/components/settings-rows"
import { RecordPanel } from "@/components/ui/record-panel"
import { useT } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"
import { useBusinessAction } from "@/lib/use-business-action"

import { NAME_MAX, readableBody } from "./integrations-model"
import { useCopy } from "./use-copy"

/** A value to copy: selected whole on focus, always written left to right. */
function CopyInput({
  id,
  label,
  value,
}: {
  id: string
  label: string
  value: string
}) {
  const t = useT()
  const copy = useCopy()
  return (
    <InputGroup>
      <InputGroupInput
        id={id}
        dir="ltr"
        readOnly
        value={value}
        onFocus={(event) => event.currentTarget.select()}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          type="button"
          size="icon-sm"
          aria-label={t("settings.integrations.copy", { label })}
          onClick={() => void copy(value)}
        >
          <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}

export function CopyField({ label, value }: { label: string; value: string }) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <CopyInput id={id} label={label} value={value} />
    </Field>
  )
}

export function CopyRow({ label, value }: { label: string; value: string }) {
  const id = `copy${useId().replace(/[^\w-]/g, "")}`
  return (
    <SettingsRow label={label} htmlFor={id} control="stack">
      <CopyInput id={id} label={label} value={value} />
    </SettingsRow>
  )
}

export function NameField({
  value,
  onChange,
  missing,
  placeholder,
  inputRef,
}: {
  value: string
  onChange: (name: string) => void
  missing: boolean
  placeholder: string
  inputRef: React.Ref<HTMLInputElement>
}) {
  const t = useT()
  const id = useId()
  return (
    <Field data-invalid={missing || undefined}>
      <FieldLabel htmlFor={id}>{t("settings.integrations.name")}</FieldLabel>
      <Input
        ref={inputRef}
        id={id}
        value={value}
        maxLength={NAME_MAX}
        autoComplete="off"
        dir="auto"
        placeholder={placeholder}
        aria-invalid={missing || undefined}
        aria-describedby={missing ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldError id={`${id}-error`}>
        {missing ? t("settings.integrations.nameMissing") : undefined}
      </FieldError>
    </Field>
  )
}

/** A labelled list of choices, any number of them. */
export function ChoiceList({
  legend,
  options,
  chosen,
  onToggle,
  all,
  error,
}: {
  legend: string
  options: readonly { value: string; label: string }[]
  chosen: readonly string[]
  onToggle: (value: string, on: boolean) => void
  /** A first choice that turns all of them on or off. */
  all?: { label: string; onToggle: (on: boolean) => void }
  error?: string
}) {
  const id = useId()
  const row = "flex min-h-9 items-center gap-3 text-sm"
  return (
    <fieldset
      className="flex min-w-0 flex-col"
      aria-describedby={error ? `${id}-error` : undefined}
    >
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {all ? (
        <label className={row}>
          <Checkbox
            checked={options.every(({ value }) => chosen.includes(value))}
            indeterminate={chosen.length > 0 && chosen.length < options.length}
            onCheckedChange={(on) => all.onToggle(on)}
          />
          {all.label}
        </label>
      ) : null}
      {options.map(({ value, label }) => (
        <label key={value} className={row}>
          <Checkbox
            checked={chosen.includes(value)}
            onCheckedChange={(on) => onToggle(value, on)}
          />
          {label}
        </label>
      ))}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </fieldset>
  )
}

/** The secret before a new one may work a day longer. */
export function KeepEarlier({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (on: boolean) => void
}) {
  const t = useT()
  return (
    <label className="flex min-h-9 items-center gap-3 text-sm">
      <Checkbox checked={checked} onCheckedChange={onChange} />
      {t("settings.integrations.keepEarlier")}
    </label>
  )
}

export type RowAction = {
  label: string
  icon: typeof Copy01Icon
  onSelect: () => void
}

/** A row's own actions, with Remove last. */
export function RowMenu({
  name,
  actions,
  onRemove,
}: {
  name: string
  actions: readonly RowAction[]
  onRemove: () => void
}) {
  const t = useT()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("settings.integrations.actionsFor", { name })}
          />
        }
      >
        <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {actions.map(({ label, icon, onSelect }) => (
          <DropdownMenuItem key={label} onClick={onSelect}>
            <HugeiconsIcon icon={icon} aria-hidden="true" />
            {label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem variant="destructive" onClick={onRemove}>
          <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
          {t("settings.integrations.remove")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Asks once, then stops the connection. Open it by mounting it. */
export function RemoveDialog({
  name,
  text,
  run,
  onRemoved,
  onClose,
}: {
  name: string
  text: string
  run: () => Promise<unknown>
  onRemoved: () => void
  onClose: () => void
}) {
  const t = useT()
  const pinned = useBusinessAction()
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const lock = useRef(false)

  async function remove() {
    if (lock.current) return
    lock.current = true
    setPending(true)
    setFailure(null)
    try {
      await pinned(run)
      pinned(onRemoved)
      toast.success(t("settings.integrations.removed", { name }))
      onClose()
    } catch (error) {
      setFailure(error)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle dir="auto">
            {t("settings.integrations.removeTitle", { name })}
          </AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        {failure ? <ErrorAlert error={failure} /> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>
            {t("settings.integrations.keep")}
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={() => void remove()}
          >
            {t("settings.integrations.remove")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** A message exactly as it went over the wire, laid out to be read. */
export function MessageBody({
  title,
  body,
}: {
  title: ReactNode
  body: unknown
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-xs text-muted-foreground">{title}</p>
      <RecordPanel variant="muted" padding="default">
        <pre
          dir="ltr"
          tabIndex={0}
          className="max-h-72 overflow-auto font-mono text-xs break-words whitespace-pre-wrap"
        >
          {readableBody(body)}
        </pre>
      </RecordPanel>
    </div>
  )
}
