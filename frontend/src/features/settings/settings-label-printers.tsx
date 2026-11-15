import {
  Add01Icon,
  Delete02Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  PrinterIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useRef, useState, type FormEvent } from "react"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  SettingsGroup,
  SettingsList,
  SettingsListIcon,
  SettingsListItem,
} from "@/components/settings-rows"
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
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "@/components/ui/autocomplete"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import {
  createLabelPrinter,
  fetchLabelPrinters,
  removeLabelPrinter,
  replaceLabelPrinter,
} from "@/lib/api"
import { useOptionalAuthUser } from "@/lib/auth"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { useIdempotencyKey } from "@/lib/idempotency"
import {
  COMMON_LABEL_ROLLS,
  LABEL_PRINTER_BRANDS,
  LABEL_PRINT_WIDTHS,
  LABEL_ROLL_LIMITS,
  formatMm,
  labelPrinterName,
  rollRowWidth,
  sameRoll,
} from "@/lib/label-printers"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { LabelPrinter, LabelPrinterWrite, LabelRoll } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { errorMessage } from "./settings-model"

/** "100 × 50 mm", or "32 × 25 mm, 3 across" for a multi-row roll. */
function rollLabel(roll: LabelRoll, t: Translate) {
  const size = {
    width: formatMm(roll.width_mm),
    height: formatMm(roll.height_mm),
  }
  return roll.across > 1
    ? t("settings.devices.labelPrinters.rollSizeAcross", {
        ...size,
        across: roll.across,
      })
    : t("settings.devices.labelPrinters.rollSize", size)
}

type RollDraft = {
  key: number
  width: string
  height: string
  gap: string
  across: string
}

type PrinterDraft = {
  brand: string
  model: string
  printWidth: string
  rolls: RollDraft[]
}

let rollKey = 0

function rollDraft(roll?: LabelRoll): RollDraft {
  rollKey += 1
  return {
    key: rollKey,
    width: roll ? formatMm(roll.width_mm) : "",
    height: roll ? formatMm(roll.height_mm) : "",
    gap: roll ? formatMm(roll.gap_mm) : "2",
    across: roll ? String(roll.across) : "1",
  }
}

function printerDraft(printer: LabelPrinter | null): PrinterDraft {
  return {
    brand: printer?.brand ?? "",
    model: printer?.model ?? "",
    printWidth:
      printer?.print_width_mm == null ? "" : formatMm(printer.print_width_mm),
    rolls: printer ? printer.rolls.map(rollDraft) : [],
  }
}

/** A millimetre value with at most 2 decimals inside its limits, or null. */
function millimetres(value: string, limits: { min: number; max: number }) {
  const text = value.trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null
  const parsed = Number(text)
  return parsed < limits.min || parsed > limits.max ? null : parsed
}

type DraftCheck = {
  brand?: string
  model?: string
  rollsError?: string
  rolls: (string | undefined)[]
  body?: LabelPrinterWrite
}

/** The server's checks (domain/label_printers.rs), with the words shown here. */
function checkDraft(draft: PrinterDraft, t: Translate): DraftCheck {
  const brand = draft.brand.trim()
  const model = draft.model.trim()
  const printWidth = draft.printWidth ? Number(draft.printWidth) : null
  const check: DraftCheck = { rolls: [] }
  if (!brand) check.brand = t("settings.devices.labelPrinters.brandRequired")
  else if (Array.from(brand).length > LABEL_ROLL_LIMITS.brand)
    check.brand = t("settings.devices.labelPrinters.brandTooLong")
  if (Array.from(model).length > LABEL_ROLL_LIMITS.model)
    check.model = t("settings.devices.labelPrinters.modelTooLong")
  if (draft.rolls.length === 0)
    check.rollsError = t("settings.devices.labelPrinters.rollsRequired")

  const rolls: LabelRoll[] = []
  for (const draftRoll of draft.rolls) {
    const width = millimetres(draftRoll.width, LABEL_ROLL_LIMITS.width)
    const height = millimetres(draftRoll.height, LABEL_ROLL_LIMITS.height)
    const gap = millimetres(draftRoll.gap, LABEL_ROLL_LIMITS.gap)
    const across = /^[1-4]$/.test(draftRoll.across.trim())
      ? Number(draftRoll.across.trim())
      : null
    let error: string | undefined
    if (width === null) error = t("settings.devices.labelPrinters.widthRange")
    else if (height === null)
      error = t("settings.devices.labelPrinters.heightRange")
    else if (gap === null) error = t("settings.devices.labelPrinters.gapRange")
    else if (across === null)
      error = t("settings.devices.labelPrinters.acrossRange")
    else {
      const roll = { width_mm: width, height_mm: height, gap_mm: gap, across }
      const row = rollRowWidth(roll)
      const limit = Math.min(LABEL_ROLL_LIMITS.row, printWidth ?? Infinity)
      if (row > limit + 1e-9)
        error = t("settings.devices.labelPrinters.rowTooWide", {
          row: formatMm(row),
          max: formatMm(limit),
        })
      else if (rolls.some((other) => sameRoll(other, roll)))
        error = t("settings.devices.labelPrinters.duplicate")
      else rolls.push(roll)
    }
    check.rolls.push(error)
  }
  if (
    !check.brand &&
    !check.model &&
    !check.rollsError &&
    check.rolls.every((error) => !error)
  ) {
    check.body = {
      brand,
      model: model || null,
      print_width_mm: printWidth,
      rolls,
    }
  }
  return check
}

/**
 * Settings › Printer and scanner › Label printer: the shop's label printers
 * by brand and model, with the rolls each takes. Their roll sizes are the
 * first choices when printing labels. People who may change the catalog add,
 * change and remove them; everyone else sees the list.
 */
export function LabelPrinterGroup() {
  const t = useT()
  const user = useOptionalAuthUser()
  const canManage = can(user, "catalog_write")
  const printers = useQuery({
    queryKey: keys.labelPrinters,
    queryFn: fetchLabelPrinters,
  })
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const [editing, setEditing] = useState<{
    session: number
    printer: LabelPrinter | null
  } | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [removing, setRemoving] = useState<LabelPrinter | null>(null)
  const [removePending, setRemovePending] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const sessions = useRef(0)
  const full = (printers.data?.length ?? 0) >= LABEL_ROLL_LIMITS.printers

  function openEditor(printer: LabelPrinter | null) {
    sessions.current += 1
    setEditing({ session: sessions.current, printer })
    setSheetOpen(true)
  }

  async function remove(printer: LabelPrinter) {
    setRemovePending(true)
    setRemoveError(null)
    try {
      await businessAction(() =>
        removeLabelPrinter(printer.id, printer.version)
      )
      await queryClient.invalidateQueries({ queryKey: keys.labelPrinters })
      setRemoving(null)
      toast.success(t("settings.devices.labelPrinters.removed"))
    } catch (error) {
      setRemoveError(errorMessage(error))
    } finally {
      setRemovePending(false)
    }
  }

  return (
    <SettingsGroup
      title={t("settings.devices.printerGroup")}
      action={
        canManage && printers.isSuccess && !full ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => openEditor(null)}
          >
            <HugeiconsIcon
              icon={Add01Icon}
              data-icon="inline-start"
              aria-hidden="true"
            />
            {t("settings.devices.labelPrinters.add")}
          </Button>
        ) : undefined
      }
    >
      <QueryGate
        isPending={printers.isPending}
        error={printers.error}
        errorTitle={t("settings.devices.labelPrinters.unavailable")}
        recovery={errorMessage(printers.error)}
        onRetry={() => void printers.refetch()}
        isRetrying={printers.isFetching}
      >
        {printers.data?.length ? (
          <SettingsList
            aria-label={t("settings.devices.labelPrinters.listLabel")}
          >
            {printers.data.map((printer) => (
              <SettingsListItem
                key={printer.id}
                media={
                  <SettingsListIcon>
                    <HugeiconsIcon icon={PrinterIcon} />
                  </SettingsListIcon>
                }
                title={<span dir="auto">{labelPrinterName(printer)}</span>}
                description={
                  <span dir="ltr">
                    {printer.rolls
                      .map((roll) => rollLabel(roll, t))
                      .join(" · ")}
                  </span>
                }
                actions={
                  canManage ? (
                    <PrinterMenu
                      printer={printer}
                      onEdit={() => openEditor(printer)}
                      onRemove={() => {
                        setRemoveError(null)
                        setRemoving(printer)
                      }}
                    />
                  ) : undefined
                }
              />
            ))}
          </SettingsList>
        ) : (
          <Empty variant="compact">
            <EmptyHeader>
              <EmptyTitle>
                {t("settings.devices.labelPrinters.emptyTitle")}
              </EmptyTitle>
              <EmptyDescription>
                {t("settings.devices.labelPrinters.emptyDescription")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </QueryGate>
      <ol className="flex list-decimal flex-col gap-2 ps-4 text-sm text-muted-foreground">
        <li>{t("settings.devices.step1")}</li>
        <li>{t("settings.devices.step2")}</li>
        <li>{t("settings.devices.step3")}</li>
      </ol>
      <div>
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link to="/catalog" />}
        >
          {t("settings.devices.openCatalog")}
        </Button>
      </div>
      {editing ? (
        <PrinterSheet
          key={editing.session}
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          printer={editing.printer}
        />
      ) : null}
      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !removePending) setRemoving(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings.devices.labelPrinters.removeTitle", {
                name: removing ? labelPrinterName(removing) : "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings.devices.labelPrinters.removeDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {removeError ? (
            <ErrorAlert
              error={new Error(removeError)}
              title={t("settings.devices.labelPrinters.notRemoved")}
            />
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removePending}>
              {t("settings.devices.labelPrinters.keep")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={removePending}
              onClick={() => {
                if (removing) void remove(removing)
              }}
            >
              {removePending ? (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              ) : null}
              {t("settings.devices.labelPrinters.remove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsGroup>
  )
}

function PrinterMenu({
  printer,
  onEdit,
  onRemove,
}: {
  printer: LabelPrinter
  onEdit: () => void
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
            aria-label={t("settings.devices.labelPrinters.actionsFor", {
              name: labelPrinterName(printer),
            })}
          />
        }
      >
        <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={onEdit}>
          <HugeiconsIcon icon={PencilEdit02Icon} aria-hidden="true" />
          {t("settings.devices.labelPrinters.edit")}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onRemove}>
          <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
          {t("settings.devices.labelPrinters.remove")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Add or change one printer in a single sheet: brand, model, print width and
 * the rolls it takes. Saving closes the sheet.
 */
function PrinterSheet({
  open,
  onOpenChange,
  printer,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  printer: LabelPrinter | null
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const [draft, setDraft] = useState(() => printerDraft(printer))
  const [attempted, setAttempted] = useState(false)
  const [pending, setPending] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const createKey = useIdempotencyKey("label-printer")
  const brandRef = useRef<HTMLInputElement>(null)
  const check = checkDraft(draft, t)
  const [initial] = useState(() =>
    JSON.stringify(stripKeys(printerDraft(printer)))
  )
  const dirty = JSON.stringify(stripKeys(draft)) !== initial
  const formId = `label-printer-form-${printer?.id ?? "new"}`

  function updateRoll(key: number, patch: Partial<RollDraft>) {
    setDraft((current) => ({
      ...current,
      rolls: current.rolls.map((roll) =>
        roll.key === key ? { ...roll, ...patch } : roll
      ),
    }))
  }

  function addRoll(roll?: LabelRoll) {
    setDraft((current) => ({
      ...current,
      rolls: [...current.rolls, rollDraft(roll)],
    }))
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAttempted(true)
    const body = check.body
    if (!body) return
    setPending(true)
    setSaveError(null)
    try {
      await businessAction(() =>
        printer
          ? replaceLabelPrinter(printer.id, {
              ...body,
              expected_version: printer.version,
            })
          : createLabelPrinter({ ...body, idempotency_key: createKey.key })
      )
      // The next printer added here is a new request.
      if (!printer) createKey.rotate()
      await queryClient.invalidateQueries({ queryKey: keys.labelPrinters })
      toast.success(
        printer
          ? t("settings.devices.labelPrinters.saved")
          : t("settings.devices.labelPrinters.added")
      )
      onOpenChange(false)
    } catch (error) {
      setSaveError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  const showBrandError = attempted || draft.brand.trim() !== ""
  const rollsFull = draft.rolls.length >= LABEL_ROLL_LIMITS.rolls

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={
        printer
          ? t("settings.devices.labelPrinters.editTitle")
          : t("settings.devices.labelPrinters.addTitle")
      }
      dirty={dirty}
      pending={pending}
      initialFocusRef={brandRef}
      form={{
        id: formId,
        onSubmit: (event) => void save(event),
        noValidate: true,
      }}
      showMobileClose={false}
      footer={(requestClose) => (
        <>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={requestClose}
          >
            {t("settings.devices.labelPrinters.cancel")}
          </Button>
          <Button type="submit" form={formId} disabled={pending}>
            {pending ? (
              <Spinner data-icon="inline-start" aria-hidden="true" />
            ) : null}
            {printer
              ? t("settings.devices.labelPrinters.save")
              : t("settings.devices.labelPrinters.add")}
          </Button>
        </>
      )}
    >
      <FieldGroup>
        <Field
          data-invalid={(showBrandError && Boolean(check.brand)) || undefined}
        >
          <FieldLabel htmlFor="label-printer-brand">
            {t("settings.devices.labelPrinters.brand")}
          </FieldLabel>
          <Autocomplete
            items={LABEL_PRINTER_BRANDS as unknown as string[]}
            value={draft.brand}
            onValueChange={(brand: string) =>
              setDraft((current) => ({ ...current, brand }))
            }
          >
            <AutocompleteInput
              ref={brandRef}
              id="label-printer-brand"
              autoComplete="off"
              maxLength={120}
              showTrigger
              aria-invalid={
                (showBrandError && Boolean(check.brand)) || undefined
              }
            />
            <AutocompletePopup>
              <AutocompleteList>
                {(brand: string) => (
                  <AutocompleteItem key={brand} value={brand}>
                    {brand}
                  </AutocompleteItem>
                )}
              </AutocompleteList>
            </AutocompletePopup>
          </Autocomplete>
          {showBrandError ? <FieldError>{check.brand}</FieldError> : null}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(check.model) || undefined}>
            <FieldLabel htmlFor="label-printer-model">
              {t("settings.devices.labelPrinters.model")}
            </FieldLabel>
            <Input
              id="label-printer-model"
              value={draft.model}
              maxLength={160}
              autoComplete="off"
              dir="auto"
              aria-invalid={Boolean(check.model) || undefined}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  model: event.target.value,
                }))
              }
            />
            <FieldError>{check.model}</FieldError>
          </Field>
          <Field>
            <FieldLabel htmlFor="label-printer-width">
              {t("settings.devices.labelPrinters.printWidth")}
            </FieldLabel>
            <AppSelect
              id="label-printer-width"
              value={draft.printWidth}
              placeholder={t(
                "settings.devices.labelPrinters.printWidthUnknown"
              )}
              clearLabel={t("settings.devices.labelPrinters.printWidthUnknown")}
              options={printWidthOptions(draft.printWidth, t)}
              onChange={(printWidth) =>
                setDraft((current) => ({ ...current, printWidth }))
              }
            />
          </Field>
        </div>
        <FieldSet>
          <FieldLegend variant="label">
            {t("settings.devices.labelPrinters.rolls")}
          </FieldLegend>
          {draft.rolls.map((roll, index) => (
            <RollFields
              key={roll.key}
              roll={roll}
              number={index + 1}
              error={check.rolls[index]}
              showError={attempted || (roll.width !== "" && roll.height !== "")}
              onChange={(patch) => updateRoll(roll.key, patch)}
              onRemove={() =>
                setDraft((current) => ({
                  ...current,
                  rolls: current.rolls.filter(
                    (other) => other.key !== roll.key
                  ),
                }))
              }
            />
          ))}
          {attempted && check.rollsError ? (
            <FieldError>{check.rollsError}</FieldError>
          ) : null}
          {rollsFull ? null : (
            <div>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button type="button" variant="outline" />}
                >
                  <HugeiconsIcon
                    icon={Add01Icon}
                    data-icon="inline-start"
                    aria-hidden="true"
                  />
                  {t("settings.devices.labelPrinters.addRoll")}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  {COMMON_LABEL_ROLLS.map((roll) => (
                    <DropdownMenuItem
                      key={`${roll.width_mm}x${roll.height_mm}x${roll.across}`}
                      onClick={() => addRoll(roll)}
                    >
                      <span dir="ltr">{rollLabel(roll, t)}</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => addRoll()}>
                    {t("settings.devices.labelPrinters.customRoll")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </FieldSet>
        {saveError ? (
          <ErrorAlert
            error={new Error(saveError)}
            title={t("settings.devices.labelPrinters.notSaved")}
          />
        ) : null}
      </FieldGroup>
    </FormSheet>
  )
}

function stripKeys(draft: PrinterDraft) {
  return {
    ...draft,
    rolls: draft.rolls.map(({ key: _key, ...roll }) => roll),
  }
}

/** The usual print widths, plus a saved width that is none of them. */
function printWidthOptions(current: string, t: Translate) {
  const options = LABEL_PRINT_WIDTHS.map((width) => ({
    value: String(width.mm),
    label: t("settings.devices.labelPrinters.printWidthOption", {
      inches: width.inches,
      mm: width.mm,
    }),
  }))
  if (current && !options.some((option) => option.value === current)) {
    options.push({
      value: current,
      label: t("settings.devices.labelPrinters.printWidthMm", { mm: current }),
    })
  }
  return options
}

/** One roll: width, height, gap and labels across, with a remove button. */
function RollFields({
  roll,
  number,
  error,
  showError,
  onChange,
  onRemove,
}: {
  roll: RollDraft
  number: number
  error: string | undefined
  showError: boolean
  onChange: (patch: Partial<RollDraft>) => void
  onRemove: () => void
}) {
  const t = useT()
  const id = `label-roll-${roll.key}`
  const invalid = showError && Boolean(error)
  const fields = [
    { name: "width", label: t("settings.devices.labelPrinters.width") },
    { name: "height", label: t("settings.devices.labelPrinters.height") },
    { name: "gap", label: t("settings.devices.labelPrinters.gap") },
    { name: "across", label: t("settings.devices.labelPrinters.across") },
  ] as const
  return (
    <div
      role="group"
      aria-label={t("settings.devices.labelPrinters.roll", { number })}
      className="flex flex-col gap-2"
    >
      <div className="flex items-end gap-2">
        <div className="grid min-w-0 flex-1 grid-cols-4 gap-2">
          {fields.map((field) => (
            <Field key={field.name} data-invalid={invalid || undefined}>
              <FieldLabel htmlFor={`${id}-${field.name}`}>
                {field.label}
              </FieldLabel>
              <Input
                id={`${id}-${field.name}`}
                inputMode={field.name === "across" ? "numeric" : "decimal"}
                dir="ltr"
                value={roll[field.name]}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? `${id}-error` : undefined}
                onChange={(event) =>
                  onChange({ [field.name]: event.target.value })
                }
              />
            </Field>
          ))}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("settings.devices.labelPrinters.removeRoll", {
            number,
          })}
          onClick={onRemove}
        >
          <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
        </Button>
      </div>
      {invalid ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </div>
  )
}
