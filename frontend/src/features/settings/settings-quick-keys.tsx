import { useId, useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  Delete02Icon,
} from "@hugeicons/core-free-icons"

import { QueryGate } from "@/components/query-state"
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
  SettingsRow,
  SettingsSaveBar,
} from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { variantTitle } from "@/features/sales-documents/use-item-lookup"
import {
  fetchPosQuickKeys,
  fetchSellVariants,
  fetchServices,
  savePosQuickKeys,
} from "@/lib/api"
import { useT, type Translate } from "@/lib/i18n/i18n"
import {
  QUICK_KEY_MAX_PAGES,
  QUICK_KEY_MAX_PER_PAGE,
  QUICK_KEY_PAGE_NAME_MAX,
  quickKeyId as keyId,
  quickKeyLayoutBody as layoutBody,
  quickKeyPageNameError as pageNameError,
} from "@/lib/pos-quick-keys"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"
import { toast } from "@/lib/toast"
import type {
  PosQuickKey,
  PosQuickKeyPage,
  PosQuickKeys,
  SellService,
  SellVariant,
} from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import { useReportSettingsDirty } from "./settings-dirty"
import { errorMessage } from "./settings-model"

/** A layout being edited, with the version it was read at. */
type Draft = { version: number; pages: PosQuickKeyPage[] }

/** The first page name of the form "Page N" that no page uses yet. */
function newPageName(pages: readonly PosQuickKeyPage[], t: Translate) {
  const used = new Set(
    pages.map((page) => page.name.trim().toLocaleLowerCase())
  )
  for (let number = pages.length + 1; ; number += 1) {
    const name = t("settings.quickKeys.newPage", { number })
    if (!used.has(name.toLocaleLowerCase())) return name
  }
}

function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/**
 * Settings › Quick keys: the shop's one-tap keys in Sell, shared by every
 * till. Pages hold keys in order; items sold by quantity and services can be
 * keys, devices cannot (they sell by IMEI or serial). The whole layout saves
 * at once over the version it was read at, so one device never silently
 * replaces another's change.
 */
export function QuickKeysSection({ canEdit }: { canEdit: boolean }) {
  const t = useT()
  const layout = useQuery({
    queryKey: keys.posQuickKeys,
    queryFn: fetchPosQuickKeys,
    staleTime: STALE.reference,
  })
  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="quick-keys-heading"
    >
      <QueryGate
        isPending={layout.isPending}
        error={layout.error}
        errorTitle={t("settings.quickKeys.unavailable")}
        recovery={errorMessage(layout.error)}
        onRetry={() => void layout.refetch()}
        isRetrying={layout.isFetching}
      >
        {layout.data ? (
          <QuickKeysEditor
            saved={layout.data}
            canEdit={canEdit && layout.data.can_edit}
          />
        ) : (
          <SectionHeader
            section="quick-keys"
            id="quick-keys-heading"
            title={t("settings.section.quickKeys")}
          />
        )}
      </QueryGate>
    </section>
  )
}

function QuickKeysEditor({
  saved,
  canEdit,
}: {
  saved: PosQuickKeys
  canEdit: boolean
}) {
  const t = useT()
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  // Null while nothing is changed: the page shows the saved layout.
  const [draft, setDraft] = useState<Draft | null>(null)
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const pages = draft?.pages ?? saved.pages
  const dirty =
    draft !== null &&
    JSON.stringify(layoutBody(draft.pages)) !==
      JSON.stringify(layoutBody(saved.pages))
  useReportSettingsDirty("quick-keys", canEdit && dirty)

  const variants = useQuery<SellVariant[]>({
    queryKey: keys.sellVariants,
    queryFn: fetchSellVariants,
    enabled: canEdit,
  })
  const services = useQuery<SellService[]>({
    queryKey: keys.sellServices,
    queryFn: fetchServices,
    enabled: canEdit,
  })
  // Active items sold by quantity and active services, as keys.
  const choices = useMemo<PosQuickKey[]>(
    () => [
      ...(variants.data ?? [])
        .filter(
          (variant) => variant.is_active && variant.tracking_mode === "quantity"
        )
        .map((variant) => ({
          kind: "variant" as const,
          id: variant.id,
          name: variantTitle(variant),
          available: true,
        })),
      ...(services.data ?? [])
        .filter((service) => service.is_active)
        .map((service) => ({
          kind: "service" as const,
          id: service.id,
          name: service.name,
          available: true,
        })),
    ],
    [variants.data, services.data]
  )
  const skuOf = useMemo(
    () =>
      new Map(
        (variants.data ?? []).map((variant) => [variant.id, variant.sku])
      ),
    [variants.data]
  )

  const nameErrors = pages.map((_, index) => pageNameError(pages, index, t))
  const invalid = nameErrors.some(Boolean)

  function change(next: (current: PosQuickKeyPage[]) => PosQuickKeyPage[]) {
    setDraft((current) => {
      const base = current ?? { version: saved.version, pages: saved.pages }
      return { version: base.version, pages: next(base.pages) }
    })
    setRequestError(null)
  }

  function changePage(
    index: number,
    next: (page: PosQuickKeyPage) => PosQuickKeyPage
  ) {
    change((current) =>
      current.map((page, other) => (other === index ? next(page) : page))
    )
  }

  function discard() {
    setDraft(null)
    setRequestError(null)
  }

  async function save() {
    if (!canEdit || pending || !dirty || invalid || !draft) return
    setPending(true)
    setRequestError(null)
    try {
      await businessAction(() =>
        savePosQuickKeys(
          layoutBody(draft.pages),
          draft.version === 0 ? null : draft.version
        )
      )
      await queryClient.invalidateQueries({ queryKey: keys.posQuickKeys })
      setDraft(null)
      toast.success(t("settings.quickKeys.savedToast"))
    } catch (error) {
      // A conflict keeps the edits on the version they were made from, so
      // saving again stays refused until Discard loads the newer layout.
      void queryClient.invalidateQueries({ queryKey: keys.posQuickKeys })
      setRequestError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  const changeCount = dirty ? 1 : 0
  const canAddPage = canEdit && pages.length < QUICK_KEY_MAX_PAGES

  return (
    <>
      <SectionHeader
        section="quick-keys"
        id="quick-keys-heading"
        title={t("settings.section.quickKeys")}
        primaryAction={
          canAddPage
            ? {
                label: t("settings.quickKeys.addPage"),
                disabled: pending,
                onClick: () =>
                  change((current) => [
                    ...current,
                    { name: newPageName(current, t), keys: [] },
                  ]),
              }
            : null
        }
      />
      {!canEdit ? (
        <SettingsPermissionNotice>
          {t("settings.quickKeys.viewOnly")}
        </SettingsPermissionNotice>
      ) : null}
      {pages.length === 0 ? (
        <Empty variant="compact">
          <EmptyHeader>
            <EmptyTitle>{t("settings.quickKeys.emptyTitle")}</EmptyTitle>
            <EmptyDescription>
              {t("settings.quickKeys.emptyDescription")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {pages.map((page, index) => (
        <QuickKeyPageEditor
          // Pages have no ids; position is their identity while editing.
          // oxlint-disable-next-line react/no-array-index-key -- see above
          key={index}
          page={page}
          index={index}
          nameError={nameErrors[index]}
          canEdit={canEdit}
          pending={pending}
          choices={choices}
          skuOf={skuOf}
          onChange={(next) => changePage(index, next)}
          onRemove={() =>
            change((current) => current.filter((_, other) => other !== index))
          }
        />
      ))}
      {canEdit ? (
        <SettingsSaveBar
          count={changeCount}
          pending={pending}
          onSave={() => void save()}
          onDiscard={discard}
          saveLabel={t("settings.quickKeys.save")}
          saveDisabled={invalid}
          error={
            requestError
              ? t("settings.quickKeys.notSavedReason", {
                  reason: requestError,
                })
              : undefined
          }
        />
      ) : null}
    </>
  )
}

function QuickKeyPageEditor({
  page,
  index,
  nameError,
  canEdit,
  pending,
  choices,
  skuOf,
  onChange,
  onRemove,
}: {
  page: PosQuickKeyPage
  index: number
  nameError: string | undefined
  canEdit: boolean
  pending: boolean
  choices: readonly PosQuickKey[]
  skuOf: ReadonlyMap<string, string>
  onChange: (next: (page: PosQuickKeyPage) => PosQuickKeyPage) => void
  onRemove: () => void
}) {
  const t = useT()
  const disabled = !canEdit || pending
  const full = page.keys.length >= QUICK_KEY_MAX_PER_PAGE
  const onPage = new Set(page.keys.map(keyId))
  const offered = choices.filter((choice) => !onPage.has(keyId(choice)))
  const title = page.name.trim() || t("settings.quickKeys.pageName")

  function moveKey(from: number, to: number) {
    onChange((current) => ({ ...current, keys: moved(current.keys, from, to) }))
  }

  return (
    <SettingsGroup
      title={title}
      action={
        canEdit ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={onRemove}
          >
            <HugeiconsIcon icon={Delete02Icon} data-icon="inline-start" />
            {t("settings.quickKeys.removePage")}
          </Button>
        ) : null
      }
    >
      <SettingsRow
        label={t("settings.quickKeys.pageName")}
        htmlFor={`quick-key-page-${index}`}
        error={nameError}
        disabled={!canEdit}
      >
        {(control) => (
          <Input
            {...control}
            value={page.name}
            maxLength={QUICK_KEY_PAGE_NAME_MAX * 2}
            disabled={disabled}
            autoComplete="off"
            onChange={(event) => {
              const name = event.target.value
              onChange((current) => ({ ...current, name }))
            }}
          />
        )}
      </SettingsRow>
      {page.keys.length ? (
        <SettingsList
          aria-label={t("settings.quickKeys.keysLabel", { name: title })}
        >
          {page.keys.map((key, position) => (
            <SettingsListItem
              key={keyId(key)}
              title={<bdi>{key.name}</bdi>}
              description={
                !key.available
                  ? t("settings.quickKeys.notSelling")
                  : key.kind === "service"
                    ? t("settings.quickKeys.service")
                    : skuOf.get(key.id)
              }
              actions={
                canEdit ? (
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={disabled || position === 0}
                      aria-label={t("settings.quickKeys.moveUp", {
                        name: key.name,
                      })}
                      onClick={() => moveKey(position, position - 1)}
                    >
                      <HugeiconsIcon icon={ArrowUp01Icon} aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={disabled || position === page.keys.length - 1}
                      aria-label={t("settings.quickKeys.moveDown", {
                        name: key.name,
                      })}
                      onClick={() => moveKey(position, position + 1)}
                    >
                      <HugeiconsIcon
                        icon={ArrowDown01Icon}
                        aria-hidden="true"
                      />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={disabled}
                      aria-label={t("settings.quickKeys.remove", {
                        name: key.name,
                      })}
                      onClick={() =>
                        onChange((current) => ({
                          ...current,
                          keys: current.keys.filter(
                            (other) => keyId(other) !== keyId(key)
                          ),
                        }))
                      }
                    >
                      <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                    </Button>
                  </div>
                ) : null
              }
            />
          ))}
        </SettingsList>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("settings.quickKeys.noKeys")}
        </p>
      )}
      {canEdit ? (
        <QuickKeyPicker
          choices={offered}
          skuOf={skuOf}
          disabled={disabled || full}
          full={full}
          onPick={(key) =>
            onChange((current) =>
              current.keys.some((other) => keyId(other) === keyId(key))
                ? current
                : { ...current, keys: [...current.keys, key] }
            )
          }
        />
      ) : null}
    </SettingsGroup>
  )
}

/** Adds an item or service to a page; the field clears after each pick. */
function QuickKeyPicker({
  choices,
  skuOf,
  disabled,
  full,
  onPick,
}: {
  choices: readonly PosQuickKey[]
  skuOf: ReadonlyMap<string, string>
  disabled: boolean
  full: boolean
  onPick: (key: PosQuickKey) => void
}) {
  const t = useT()
  const id = useId()
  // Remounting clears the field after each pick.
  const [generation, setGeneration] = useState(0)
  const byId = useMemo(
    () => new Map(choices.map((choice) => [keyId(choice), choice])),
    [choices]
  )
  const items = useMemo(() => [...byId.keys()], [byId])
  const labelFor = (value: string) => byId.get(value)?.name ?? ""
  const detailFor = (value: string) => {
    const choice = byId.get(value)
    if (!choice) return ""
    return choice.kind === "service"
      ? t("settings.quickKeys.service")
      : (skuOf.get(choice.id) ?? "")
  }
  return (
    <Field data-invalid={full || undefined}>
      <FieldLabel htmlFor={id}>{t("settings.quickKeys.addKey")}</FieldLabel>
      <Combobox<string>
        key={generation}
        items={items}
        value={null}
        onValueChange={(next) => {
          const choice = next ? byId.get(next) : undefined
          if (!choice) return
          onPick(choice)
          setGeneration((current) => current + 1)
        }}
        itemToStringLabel={labelFor}
        filter={(value, search) => {
          const needle = search.trim().toLocaleLowerCase()
          return (
            !needle ||
            `${labelFor(value)} ${detailFor(value)}`
              .toLocaleLowerCase()
              .includes(needle)
          )
        }}
        disabled={disabled}
        autoHighlight
      >
        <ComboboxInput
          id={id}
          placeholder={t("settings.quickKeys.addKeyPlaceholder")}
          disabled={disabled}
          className="w-full"
          triggerLabel={t("settings.quickKeys.showChoices")}
        />
        <ComboboxContent>
          <ComboboxEmpty>{t("settings.quickKeys.noMatch")}</ComboboxEmpty>
          <ComboboxList>
            {(value: string) => (
              <ComboboxItem key={value} value={value}>
                <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
                  <bdi className="min-w-0 truncate">{labelFor(value)}</bdi>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {detailFor(value)}
                  </span>
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {full ? (
        <FieldError>
          {t("settings.quickKeys.pageFull", { max: QUICK_KEY_MAX_PER_PAGE })}
        </FieldError>
      ) : null}
    </Field>
  )
}
