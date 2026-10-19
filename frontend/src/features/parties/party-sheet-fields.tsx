import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Add01Icon,
  Cancel01Icon,
  Copy01Icon,
  Delete02Icon,
  GoogleIcon,
  Mail01Icon,
  MapsLocation01Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  SmartPhone01Icon,
  Tick02Icon,
  WhatsappIcon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { errorMessage } from "@/components/form-utils"
import {
  NotAdded,
  RecordRow,
  STACKED_ROW_GRID,
} from "@/components/record-profile"
import { ActionChipLabel } from "@/components/record-sheet-parts"
import { ACTION_CHIP_CLASS } from "@/components/record-sheet-model"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { PhoneNumberInput } from "@/components/phone-number-input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { useFitRowActions } from "@/hooks/use-fit-row-actions"
import {
  partyEmailProblem as emailProblem,
  partyPhoneProblem as phoneProblem,
} from "@/lib/party-profile"
import { formatPhone, splitPhone } from "@/lib/phone-number"
import type { Party } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { ContactChoiceText } from "./contact-choice-text"
import {
  gmailComposeHref,
  mailtoHref,
  whatsAppHref,
  type ContactChoice,
} from "./party-contact-links"
import type { PartyExtraContactField } from "./party-request"
import { usePartyFieldSave } from "./party-sheet-model"

/*
 * Contact and detail rows shared by the customer and supplier record sheets:
 * the in-place field, the more mobiles and emails under a main one, the
 * header's contact chips and the call, WhatsApp, email, map and copy
 * shortcuts beside a saved value.
 */

async function copyText(value: string, copied: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success(copied)
  } catch {
    toast.error("Could not copy. Select the text and copy it instead.")
  }
}

/**
 * Email choices: the device's mail app, Gmail in the browser, or copying the
 * address for any other service.
 */
function EmailMenu({
  email,
  trigger,
  children,
}: {
  email: string
  trigger: ReactElement
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger}>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <EmailMenuItems email={email} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function EmailMenuItems({ email }: { email: string }) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuItem render={<a href={mailtoHref(email)} />}>
        <HugeiconsIcon icon={Mail01Icon} aria-hidden="true" />
        Open in mail app
      </DropdownMenuItem>
      <DropdownMenuItem
        render={
          <a href={gmailComposeHref(email)} target="_blank" rel="noreferrer" />
        }
      >
        <HugeiconsIcon icon={GoogleIcon} aria-hidden="true" />
        Open in Gmail
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={() => void copyText(email, "Email address copied.")}
      >
        <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
        Copy email address
      </DropdownMenuItem>
    </DropdownMenuGroup>
  )
}

/**
 * The header's Email chip: the email choices for the one saved address, or a
 * short menu that asks which when there are several. Nothing without one.
 */
export function EmailChip({ choices }: { choices: readonly ContactChoice[] }) {
  const only = choices.length === 1 ? choices[0] : undefined
  if (only)
    return (
      <EmailMenu
        email={only.value}
        trigger={
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={`Email ${only.value}`}
          />
        }
      >
        <ActionChipLabel icon={Mail01Icon} label="Email" />
      </EmailMenu>
    )
  return choices.length ? (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Email: choose an address"
          />
        }
      >
        <ActionChipLabel icon={Mail01Icon} label="Email" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" width="content">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Which email?</DropdownMenuLabel>
          {choices.map((choice) => (
            <DropdownMenuSub key={choice.value}>
              <DropdownMenuSubTrigger>
                <ContactChoiceText choice={choice} />
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <EmailMenuItems email={choice.value} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null
}

/**
 * A header chip that dials or chats: straight to the one saved number, or a
 * short menu that asks which when there are several.
 */
export function ContactChip({
  choices,
  icon,
  label,
  href,
  external = false,
}: {
  choices: readonly ContactChoice[]
  icon: IconSvgElement
  label: string
  href: (value: string) => string
  external?: boolean
}) {
  // WhatsApp opens in its own tab; a call stays with the device's dialer.
  const opens = external ? { target: "_blank", rel: "noreferrer" } : {}
  const only = choices.length === 1 ? choices[0] : undefined
  if (only)
    return (
      <a
        href={href(only.value)}
        {...opens}
        aria-label={`${label} ${only.value}`}
        className={ACTION_CHIP_CLASS}
      >
        <ActionChipLabel icon={icon} label={label} />
      </a>
    )
  if (!choices.length) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={`${label}: choose a number`}
          />
        }
      >
        <ActionChipLabel icon={icon} label={label} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" width="content">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Which number?</DropdownMenuLabel>
          {choices.map((choice) => (
            <DropdownMenuItem
              key={choice.value}
              render={<a href={href(choice.value)} {...opens} />}
            >
              <ContactChoiceText choice={choice} />
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function CopyButton({
  value,
  label,
  copied,
}: {
  value: string
  label: string
  copied: string
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      onClick={() => void copyText(value, copied)}
    >
      <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
    </Button>
  )
}

export type InlineEditor =
  | {
      kind: "text"
      type?: "text" | "tel" | "email" | "url"
      maxLength?: number
    }
  | { kind: "multiline"; maxLength?: number }
  | { kind: "select"; options: readonly { value: string; label: string }[] }
  /** Country code (Qatar unless the number says otherwise) and number. */
  | { kind: "phone" }

/**
 * A detail that turns into its field with one click: Save (or Enter) keeps
 * it, Cancel (or Escape) puts the value back. Without edit rights it is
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
  onSave,
  actions,
  startEditing = false,
  onCancel,
  onRemove,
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
  onSave: (value: string) => Promise<unknown>
  /** Shortcuts beside the read value (WhatsApp, copy). */
  actions?: ReactNode
  /** Opens straight into its field, as a just-added extra mobile does. */
  startEditing?: boolean
  /** Called when editing ends without a save. */
  onCancel?: () => void
  /** Deletes the value; offered beside Save while editing (extras only). */
  onRemove?: () => Promise<unknown>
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
  const save = useMutation({
    mutationFn: (next: string) => onSave(next),
    onSuccess: () => {
      stopEditing()
      toast.success(`${label} saved.`)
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

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    if (draft.trim() === value.trim()) {
      cancel()
      return
    }
    const issue = validate?.(draft)
    if (issue) {
      setProblem(issue)
      return
    }
    setProblem(null)
    save.mutate(draft)
  }

  // Escape anywhere in the form (the field, Save, Cancel, Remove) leaves the
  // field without closing the sheet around it.
  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Escape") return
    event.preventDefault()
    event.stopPropagation()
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
  const shown = blank ? null : (display ?? value)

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
            className="flex min-w-0 items-start gap-1"
            onSubmit={submit}
            onKeyDown={onKeyDown}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              {editor.kind === "multiline" ? (
                <Textarea
                  {...fieldProps}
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
                  {editor.options.map((option) => (
                    <NativeSelectOption key={option.value} value={option.value}>
                      {option.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ) : (
                <Input
                  {...fieldProps}
                  dir="auto"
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

/** Adds one more mobile or email under the row it sits in. */
function AddAnotherButton({
  label,
  onClick,
}: {
  label: string
  onClick?: () => void
}) {
  return onClick ? (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      onClick={onClick}
    >
      <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
    </Button>
  ) : null
}

/**
 * A row's shortcut buttons beside its value, or, when they would push the
 * value onto a second line (a narrow phone), one ⋯ menu with the same
 * choices, so the label and value always share one line.
 */
function FitRowActions({
  label,
  buttons,
  menu,
}: {
  /** Accessible name of the ⋯ menu, for example "Choices for 5555 1234". */
  label: string
  buttons: ReactNode
  /** `DropdownMenuGroup`s with the buttons' choices. */
  menu: ReactNode
}) {
  const anchor = useRef<HTMLSpanElement>(null)
  useFitRowActions(anchor)
  return (
    <span ref={anchor} className="contents">
      <span className="contents in-data-[actions=menu]:hidden">{buttons}</span>
      <span className="hidden in-data-[actions=menu]:contents">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={label}
              />
            }
          >
            <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">{menu}</DropdownMenuContent>
        </DropdownMenu>
      </span>
    </span>
  )
}

/** The ⋯ menu's Add another, before the row's other choices. */
function AddAnotherItem({
  label,
  onClick,
}: {
  label: string
  onClick?: () => void
}) {
  return onClick ? (
    <>
      <DropdownMenuGroup>
        <DropdownMenuItem onClick={onClick}>
          <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
          {label}
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
    </>
  ) : null
}

export function PhoneActions({
  phone,
  onAdd,
}: {
  phone: string
  /** Shows + before WhatsApp to add another mobile. */
  onAdd?: () => void
}) {
  const chat = whatsAppHref(phone)
  const number = formatPhone(phone)
  return (
    <FitRowActions
      label={`Choices for ${number}`}
      buttons={
        <>
          <AddAnotherButton label="Add another mobile" onClick={onAdd} />
          {chat ? (
            <a
              href={chat}
              target="_blank"
              rel="noreferrer"
              aria-label={`WhatsApp ${number}`}
              className={buttonVariants({ variant: "ghost", size: "icon" })}
            >
              <HugeiconsIcon icon={WhatsappIcon} aria-hidden="true" />
            </a>
          ) : null}
          <CopyButton
            value={number}
            label={`Copy ${number}`}
            copied="Mobile number copied."
          />
        </>
      }
      menu={
        <>
          <AddAnotherItem label="Add mobile" onClick={onAdd} />
          <DropdownMenuGroup>
            {chat ? (
              <DropdownMenuItem
                render={<a href={chat} target="_blank" rel="noreferrer" />}
              >
                <HugeiconsIcon icon={WhatsappIcon} aria-hidden="true" />
                WhatsApp
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              onClick={() => void copyText(number, "Mobile number copied.")}
            >
              <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
              Copy number
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </>
      }
    />
  )
}

export function EmailActions({
  email,
  onAdd,
}: {
  email: string
  /** Shows + before the email menu to add another email. */
  onAdd?: () => void
}) {
  return (
    <FitRowActions
      label={`Choices for ${email}`}
      buttons={
        <>
          <AddAnotherButton label="Add another email" onClick={onAdd} />
          <EmailMenu
            email={email}
            trigger={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Email choices for ${email}`}
              />
            }
          >
            <HugeiconsIcon icon={Mail01Icon} aria-hidden="true" />
          </EmailMenu>
          <CopyButton
            value={email}
            label={`Copy ${email}`}
            copied="Email address copied."
          />
        </>
      }
      menu={
        <>
          <AddAnotherItem label="Add email" onClick={onAdd} />
          <EmailMenuItems email={email} />
        </>
      }
    />
  )
}

export function MapActions({
  mapUrl,
  label,
  provider,
}: {
  mapUrl: string
  label: string
  provider: string
}) {
  return (
    <>
      <a
        href={mapUrl}
        target="_blank"
        rel="noreferrer"
        aria-label={`Open ${label} in ${provider}`}
        className={buttonVariants({ variant: "ghost", size: "icon" })}
      >
        <HugeiconsIcon icon={MapsLocation01Icon} aria-hidden="true" />
      </a>
      <CopyButton
        value={mapUrl}
        label="Copy map link"
        copied="Map link copied."
      />
    </>
  )
}

/** A saved map link as its place name over the map service's name. */
export function MapLinkText({
  map,
}: {
  map: { label: string; provider: string }
}) {
  return (
    <span className="flex min-w-0 flex-col items-start">
      <span className="truncate">{map.label}</span>
      <span className="text-xs text-foreground/65">{map.provider}</span>
    </span>
  )
}

/** At most this many more mobiles or emails per list (the server's limit). */
export const MAX_EXTRA_CONTACTS = 10

/** The main value each list of extras sits under. */
const MAIN_CONTACT_FIELD = {
  extra_phones: "phone",
  extra_emails: "email",
  contact_extra_phones: "contact_phone",
  contact_extra_emails: "contact_email",
} as const satisfies Record<PartyExtraContactField, keyof Party>

/** How two mobiles or emails compare: digits with their country code, or the address in any case. */
function contactKey(value: string, phone: boolean): string {
  if (!phone) return value.trim().toLowerCase()
  const { dial, national } = splitPhone(value)
  return `${dial}${national.replace(/\D/g, "")}`
}

/**
 * The more mobiles or emails saved beside a main one, as "Mobile 2",
 * "Mobile 3"…, each edited in place; the trash beside Save (or clearing it)
 * removes one, while the main value never offers it. `adding` opens
 * a new empty row at the end (the + beside the main one or the last saved
 * one), which goes away again on Cancel or when left blank.
 */
export function ExtraContacts({
  party,
  field,
  canEdit,
  adding,
  onAdd,
  onAddDone,
}: {
  party: Party
  field: PartyExtraContactField
  canEdit: boolean
  adding: boolean
  /** Opens a new row; shown as + on the last saved row. */
  onAdd?: () => void
  onAddDone: () => void
}) {
  const saveField = usePartyFieldSave(party)
  const values = party[field] ?? []
  const main = party[MAIN_CONTACT_FIELD[field]] ?? ""
  const phone = field === "extra_phones" || field === "contact_extra_phones"
  const noun = phone ? "Mobile" : "Email"
  // Each row sends the whole list, so one save at a time: a second would
  // carry the list from before the first and undo it.
  const saving = useRef(false)
  async function saveList(next: readonly string[]) {
    if (saving.current)
      throw new Error(
        `Another ${noun.toLowerCase()} is still saving. Try again in a moment.`
      )
    saving.current = true
    try {
      await saveField({ field, value: next })
    } finally {
      saving.current = false
    }
  }
  // The server keeps one of each, so a repeat is refused here, not dropped.
  function validate(next: string, index: number): string | undefined {
    const problem = phone ? phoneProblem(next) : emailProblem(next)
    if (problem || !next.trim()) return problem
    const key = contactKey(next, phone)
    const taken = [main, ...values.filter((_, position) => position !== index)]
    return taken.some((item) => item.trim() && contactKey(item, phone) === key)
      ? `This ${noun.toLowerCase()} is already saved.`
      : undefined
  }
  const row = (value: string, index: number, added: boolean) => (
    <InlineField
      key={added ? "added" : index}
      icon={phone ? SmartPhone01Icon : Mail01Icon}
      label={`${noun} ${index + 2}`}
      value={value}
      display={phone ? <bdi>{formatPhone(value)}</bdi> : undefined}
      addLabel={`Add ${noun.toLowerCase()}`}
      canEdit={canEdit}
      editor={
        phone
          ? { kind: "phone" }
          : { kind: "text", type: "email", maxLength: 254 }
      }
      validate={(next) => validate(next, index)}
      startEditing={added}
      onCancel={added ? onAddDone : undefined}
      onRemove={
        added
          ? undefined
          : () => saveList(values.filter((_, position) => position !== index))
      }
      onSave={async (next) => {
        if (added) {
          await saveList([...values, next])
          onAddDone()
        } else {
          await saveList(
            values.map((item, position) => (position === index ? next : item))
          )
        }
      }}
      actions={
        added ? undefined : phone ? (
          <PhoneActions
            phone={value}
            onAdd={index === values.length - 1 ? onAdd : undefined}
          />
        ) : (
          <EmailActions
            email={value}
            onAdd={index === values.length - 1 ? onAdd : undefined}
          />
        )
      }
    />
  )
  return (
    <>
      {values.map((value, index) => row(value, index, false))}
      {adding ? row("", values.length, true) : null}
    </>
  )
}
