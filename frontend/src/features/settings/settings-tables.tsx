import {
  Add01Icon,
  Delete02Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  RestaurantTableIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRef, useState, type FormEvent } from "react"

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
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import {
  createDiningTable,
  fetchDiningTables,
  removeDiningTable,
  replaceDiningTable,
} from "@/lib/api"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { DiningTable, DiningTableWrite, ShopSettings } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { SectionHeader } from "./settings-chrome"
import { errorMessage } from "./settings-model"
import { ServiceChargeGroup } from "./settings-service-charge"

/** The server's limits (migration 0121). */
const NAME_MAX = 40
const SEATS_MAX = 99
const TABLES_MAX = 300

type TableDraft = { label: string; area: string; seats: string }

function tableDraft(table: DiningTable | null): TableDraft {
  return {
    label: table?.label ?? "",
    area: table?.area ?? "",
    seats: table?.seats ? String(table.seats) : "",
  }
}

function checkDraft(
  draft: TableDraft,
  t: Translate
): { label?: string; seats?: string; body?: DiningTableWrite } {
  const label = draft.label.trim()
  const seatsText = draft.seats.trim()
  const seats = seatsText === "" ? null : Number(seatsText)
  const problems = {
    label: label ? undefined : t("settings.tables.nameNeeded"),
    seats:
      seats === null ||
      (Number.isInteger(seats) && seats >= 1 && seats <= SEATS_MAX)
        ? undefined
        : t("settings.tables.seatsRange"),
  }
  if (problems.label || problems.seats) return problems
  return {
    body: { label, area: draft.area.trim() || null, seats },
  }
}

/** Tables grouped by area in plan order; tables without an area come last. */
function byArea(tables: readonly DiningTable[]) {
  const groups = new Map<string, DiningTable[]>()
  for (const table of tables) {
    const area = table.area ?? ""
    groups.set(area, [...(groups.get(area) ?? []), table])
  }
  return [...groups.entries()].sort(
    ([a], [b]) => Number(a === "") - Number(b === "")
  )
}

/**
 * Settings › Tables: the shop's table plan (name, area and seats). Sell
 * offers these names for a dine-in order and Open orders groups by them.
 * Orders keep the table as text, so changing the plan changes no order.
 */
export function TablesSection({
  canManage,
  settings,
}: {
  canManage: boolean
  settings?: ShopSettings
}) {
  const t = useT()
  const tables = useQuery({
    queryKey: keys.diningTables,
    queryFn: fetchDiningTables,
  })
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const addRef = useRef<HTMLButtonElement>(null)
  const sessions = useRef(0)
  const [editing, setEditing] = useState<{
    session: number
    table: DiningTable | null
  } | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [removing, setRemoving] = useState<DiningTable | null>(null)
  const [removePending, setRemovePending] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const full = (tables.data?.length ?? 0) >= TABLES_MAX
  const areas = [
    ...new Set(
      (tables.data ?? []).flatMap((table) => (table.area ? [table.area] : []))
    ),
  ]

  function openEditor(table: DiningTable | null) {
    sessions.current += 1
    setEditing({ session: sessions.current, table })
    setSheetOpen(true)
  }

  async function remove(table: DiningTable) {
    setRemovePending(true)
    setRemoveError(null)
    try {
      await businessAction(() => removeDiningTable(table.id))
      await queryClient.invalidateQueries({ queryKey: keys.diningTables })
      setRemoving(null)
      toast.success(t("settings.tables.removed"))
    } catch (error) {
      setRemoveError(errorMessage(error))
    } finally {
      setRemovePending(false)
    }
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="tables-heading"
    >
      <SectionHeader
        section="tables"
        id="tables-heading"
        title={t("settings.section.tables")}
        primaryActionRef={addRef}
        primaryAction={
          canManage && tables.isSuccess && !full
            ? {
                label: t("settings.tables.add"),
                shortLabel: t("settings.tables.addShort"),
                onClick: () => openEditor(null),
              }
            : null
        }
      />
      <QueryGate
        isPending={tables.isPending}
        error={tables.error}
        errorTitle={t("settings.tables.unavailable")}
        recovery={errorMessage(tables.error)}
        onRetry={() => void tables.refetch()}
        isRetrying={tables.isFetching}
      >
        {tables.data?.length ? (
          byArea(tables.data).map(([area, inArea]) => (
            <SettingsGroup
              key={area || "no-area"}
              title={
                <span dir="auto">{area || t("settings.tables.noArea")}</span>
              }
            >
              <SettingsList aria-label={area || t("settings.tables.noArea")}>
                {inArea.map((table) => (
                  <SettingsListItem
                    key={table.id}
                    media={
                      <SettingsListIcon>
                        <HugeiconsIcon icon={RestaurantTableIcon} />
                      </SettingsListIcon>
                    }
                    title={<span dir="auto">{table.label}</span>}
                    description={
                      table.seats === 1
                        ? t("settings.tables.seatsOne")
                        : table.seats
                          ? t("settings.tables.seatsCount", {
                              count: table.seats,
                            })
                          : undefined
                    }
                    actions={
                      canManage ? (
                        <TableMenu
                          table={table}
                          onEdit={() => openEditor(table)}
                          onRemove={() => {
                            setRemoveError(null)
                            setRemoving(table)
                          }}
                        />
                      ) : undefined
                    }
                  />
                ))}
              </SettingsList>
            </SettingsGroup>
          ))
        ) : (
          <Empty variant="compact">
            <EmptyHeader>
              <EmptyTitle>{t("settings.tables.emptyTitle")}</EmptyTitle>
              <EmptyDescription>
                {t("settings.tables.emptyDescription")}
              </EmptyDescription>
            </EmptyHeader>
            {canManage && tables.isSuccess ? (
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
                {t("settings.tables.add")}
              </Button>
            ) : null}
          </Empty>
        )}
      </QueryGate>
      {settings ? (
        <ServiceChargeGroup settings={settings} canManage={canManage} />
      ) : null}
      {editing ? (
        <TableSheet
          key={editing.session}
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          table={editing.table}
          areas={areas}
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
              {t("settings.tables.removeTitle", {
                name: removing?.label ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings.tables.removeDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {removeError ? (
            <ErrorAlert
              error={new Error(removeError)}
              title={t("settings.tables.notRemoved")}
            />
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removePending}>
              {t("settings.tables.keep")}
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
              {t("settings.tables.remove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

function TableMenu({
  table,
  onEdit,
  onRemove,
}: {
  table: DiningTable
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
            aria-label={t("settings.tables.actionsFor", { name: table.label })}
          />
        }
      >
        <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={onEdit}>
          <HugeiconsIcon icon={PencilEdit02Icon} aria-hidden="true" />
          {t("settings.tables.edit")}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onRemove}>
          <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
          {t("settings.tables.remove")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Add or change one table: its name, area and seats. Saving closes it. */
function TableSheet({
  open,
  onOpenChange,
  table,
  areas,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  table: DiningTable | null
  areas: readonly string[]
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const [draft, setDraft] = useState(() => tableDraft(table))
  const [attempted, setAttempted] = useState(false)
  const [pending, setPending] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const [initial] = useState(() => JSON.stringify(tableDraft(table)))
  const dirty = JSON.stringify(draft) !== initial
  const check = checkDraft(draft, t)
  const formId = `dining-table-form-${table?.id ?? "new"}`

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAttempted(true)
    const body = check.body
    if (!body) return
    setPending(true)
    setSaveError(null)
    try {
      await businessAction(() =>
        table ? replaceDiningTable(table.id, body) : createDiningTable(body)
      )
      await queryClient.invalidateQueries({ queryKey: keys.diningTables })
      toast.success(
        table ? t("settings.tables.saved") : t("settings.tables.added")
      )
      onOpenChange(false)
    } catch (error) {
      setSaveError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={
        table ? t("settings.tables.editTitle") : t("settings.tables.addTitle")
      }
      dirty={dirty}
      pending={pending}
      initialFocusRef={nameRef}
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
            {t("settings.tables.cancel")}
          </Button>
          <Button type="submit" form={formId} disabled={pending}>
            {pending ? (
              <Spinner data-icon="inline-start" aria-hidden="true" />
            ) : null}
            {table ? t("settings.tables.save") : t("settings.tables.addShort")}
          </Button>
        </>
      )}
    >
      <FieldGroup>
        {saveError ? (
          <ErrorAlert
            error={new Error(saveError)}
            title={t("settings.tables.notSaved")}
          />
        ) : null}
        <Field data-invalid={(attempted && Boolean(check.label)) || undefined}>
          <FieldLabel htmlFor="dining-table-name">
            {t("settings.tables.name")}
          </FieldLabel>
          <Input
            ref={nameRef}
            id="dining-table-name"
            value={draft.label}
            maxLength={NAME_MAX}
            autoComplete="off"
            dir="auto"
            placeholder={t("settings.tables.namePlaceholder")}
            aria-invalid={(attempted && Boolean(check.label)) || undefined}
            onChange={(event) =>
              setDraft((current) => ({ ...current, label: event.target.value }))
            }
          />
          {attempted ? <FieldError>{check.label}</FieldError> : null}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="dining-table-area">
              {t("settings.tables.area")}
            </FieldLabel>
            <Autocomplete
              items={areas as string[]}
              value={draft.area}
              onValueChange={(area: string) =>
                setDraft((current) => ({ ...current, area }))
              }
            >
              <AutocompleteInput
                id="dining-table-area"
                autoComplete="off"
                maxLength={NAME_MAX}
                dir="auto"
                placeholder={t("settings.tables.areaPlaceholder")}
                showTrigger={areas.length > 0}
              />
              <AutocompletePopup>
                <AutocompleteList>
                  {(area: string) => (
                    <AutocompleteItem key={area} value={area}>
                      {area}
                    </AutocompleteItem>
                  )}
                </AutocompleteList>
              </AutocompletePopup>
            </Autocomplete>
          </Field>
          <Field data-invalid={Boolean(check.seats) || undefined}>
            <FieldLabel htmlFor="dining-table-seats">
              {t("settings.tables.seats")}
            </FieldLabel>
            <Input
              id="dining-table-seats"
              value={draft.seats}
              inputMode="numeric"
              autoComplete="off"
              maxLength={2}
              aria-invalid={Boolean(check.seats) || undefined}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  seats: event.target.value,
                }))
              }
            />
            <FieldError>{check.seats}</FieldError>
          </Field>
        </div>
      </FieldGroup>
    </FormSheet>
  )
}
