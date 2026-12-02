import {
  Add01Icon,
  MoreHorizontalIcon,
  Motorbike01Icon,
  PencilEdit02Icon,
  ToggleOffIcon,
  ToggleOnIcon,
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
import { Badge } from "@/components/ui/badge"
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import {
  createSalesChannel,
  fetchParties,
  fetchSalesChannels,
  replaceSalesChannel,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { SalesChannel } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  SALES_CHANNEL_NAME_MAX,
  SALES_CHANNELS_MAX,
  checkSalesChannelDraft,
  percentText,
  salesChannelDraft,
  sortSalesChannels,
  toggledSalesChannel,
} from "./sales-channel-model"
import { SectionHeader } from "./settings-chrome"
import { errorMessage } from "./settings-model"

/**
 * Settings › Delivery apps: the apps (and own riders) that deliver the
 * shop's orders. An app pays as its customer and keeps its commission;
 * sales keep the name and percent they were made with. Channels are turned
 * off, never removed, so old sales and payouts still read.
 */
export function SalesChannelsSection({ canManage }: { canManage: boolean }) {
  const t = useT()
  const channels = useQuery({
    queryKey: keys.salesChannels,
    queryFn: fetchSalesChannels,
  })
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const addRef = useRef<HTMLButtonElement>(null)
  const sessions = useRef(0)
  const [editing, setEditing] = useState<{
    session: number
    channel: SalesChannel | null
  } | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const full = (channels.data?.length ?? 0) >= SALES_CHANNELS_MAX

  function openEditor(channel: SalesChannel | null) {
    sessions.current += 1
    setEditing({ session: sessions.current, channel })
    setSheetOpen(true)
  }

  async function toggle(channel: SalesChannel) {
    try {
      await businessAction(() =>
        replaceSalesChannel(channel.id, toggledSalesChannel(channel))
      )
      await queryClient.invalidateQueries({ queryKey: keys.salesChannels })
      toast.success(
        channel.active
          ? t("settings.deliveryApps.turnedOff", { name: channel.name })
          : t("settings.deliveryApps.turnedOn", { name: channel.name })
      )
    } catch (error) {
      toast.error(t("settings.deliveryApps.notSaved"), {
        description: errorMessage(error),
      })
    }
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="delivery-apps-heading"
    >
      <SectionHeader
        section="delivery-apps"
        id="delivery-apps-heading"
        title={t("settings.section.deliveryApps")}
        primaryActionRef={addRef}
        primaryAction={
          canManage && channels.isSuccess && !full
            ? {
                label: t("settings.deliveryApps.add"),
                shortLabel: t("settings.deliveryApps.addShort"),
                onClick: () => openEditor(null),
              }
            : null
        }
      />
      <QueryGate
        isPending={channels.isPending}
        error={channels.error}
        errorTitle={t("settings.deliveryApps.unavailable")}
        recovery={errorMessage(channels.error)}
        onRetry={() => void channels.refetch()}
        isRetrying={channels.isFetching}
      >
        {channels.data?.length ? (
          <SettingsGroup title={t("settings.section.deliveryApps")} hideTitle>
            <SettingsList aria-label={t("settings.section.deliveryApps")}>
              {sortSalesChannels(channels.data).map((channel) => (
                <SettingsListItem
                  key={channel.id}
                  media={
                    <SettingsListIcon>
                      <HugeiconsIcon icon={Motorbike01Icon} />
                    </SettingsListIcon>
                  }
                  title={
                    <span className="flex min-w-0 items-center gap-2">
                      <span dir="auto" className="truncate">
                        {channel.name}
                      </span>
                      {channel.active ? null : (
                        <Badge variant="outline">
                          {t("settings.deliveryApps.off")}
                        </Badge>
                      )}
                    </span>
                  }
                  description={
                    channel.customer_name
                      ? t("settings.deliveryApps.paysAs", {
                          percent: percentText(channel.commission_percent),
                          customer: channel.customer_name,
                        })
                      : t("settings.deliveryApps.ownRiders", {
                          percent: percentText(channel.commission_percent),
                        })
                  }
                  actions={
                    canManage ? (
                      <ChannelMenu
                        channel={channel}
                        onEdit={() => openEditor(channel)}
                        onToggle={() => void toggle(channel)}
                      />
                    ) : undefined
                  }
                />
              ))}
            </SettingsList>
          </SettingsGroup>
        ) : (
          <Empty variant="compact">
            <EmptyHeader>
              <EmptyTitle>{t("settings.deliveryApps.emptyTitle")}</EmptyTitle>
              <EmptyDescription>
                {t("settings.deliveryApps.emptyDescription")}
              </EmptyDescription>
            </EmptyHeader>
            {canManage && channels.isSuccess ? (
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
                {t("settings.deliveryApps.add")}
              </Button>
            ) : null}
          </Empty>
        )}
      </QueryGate>
      {editing ? (
        <ChannelSheet
          key={editing.session}
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          channel={editing.channel}
        />
      ) : null}
    </section>
  )
}

function ChannelMenu({
  channel,
  onEdit,
  onToggle,
}: {
  channel: SalesChannel
  onEdit: () => void
  onToggle: () => void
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
            aria-label={t("settings.deliveryApps.actionsFor", {
              name: channel.name,
            })}
          />
        }
      >
        <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={onEdit}>
          <HugeiconsIcon icon={PencilEdit02Icon} aria-hidden="true" />
          {t("settings.deliveryApps.edit")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onToggle}>
          <HugeiconsIcon
            icon={channel.active ? ToggleOffIcon : ToggleOnIcon}
            aria-hidden="true"
          />
          {channel.active
            ? t("settings.deliveryApps.turnOff")
            : t("settings.deliveryApps.turnOn")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Add or change one channel: name, commission and the customer it pays as. */
function ChannelSheet({
  open,
  onOpenChange,
  channel,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  channel: SalesChannel | null
}) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const [draft, setDraft] = useState(() => salesChannelDraft(channel))
  const [attempted, setAttempted] = useState(false)
  const [pending, setPending] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const [initial] = useState(() => JSON.stringify(salesChannelDraft(channel)))
  const dirty = JSON.stringify(draft) !== initial
  const check = checkSalesChannelDraft(draft)
  const formId = `sales-channel-form-${channel?.id ?? "new"}`
  const nameInvalid = attempted && Boolean(check.name)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAttempted(true)
    const body = check.body
    if (!body) return
    setPending(true)
    setSaveError(null)
    try {
      await businessAction(() =>
        channel
          ? replaceSalesChannel(channel.id, body)
          : createSalesChannel(body)
      )
      await queryClient.invalidateQueries({ queryKey: keys.salesChannels })
      toast.success(
        channel
          ? t("settings.deliveryApps.saved")
          : t("settings.deliveryApps.added")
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
        channel
          ? t("settings.deliveryApps.editTitle")
          : t("settings.deliveryApps.addTitle")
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
            {t("settings.deliveryApps.cancel")}
          </Button>
          <Button type="submit" form={formId} disabled={pending}>
            {pending ? (
              <Spinner data-icon="inline-start" aria-hidden="true" />
            ) : null}
            {channel
              ? t("settings.deliveryApps.save")
              : t("settings.deliveryApps.addShort")}
          </Button>
        </>
      )}
    >
      <FieldGroup>
        {saveError ? (
          <ErrorAlert
            error={new Error(saveError)}
            title={t("settings.deliveryApps.notSaved")}
          />
        ) : null}
        <Field data-invalid={nameInvalid || undefined}>
          <FieldLabel htmlFor="sales-channel-name">
            {t("settings.deliveryApps.name")}
          </FieldLabel>
          <Input
            ref={nameRef}
            id="sales-channel-name"
            value={draft.name}
            maxLength={SALES_CHANNEL_NAME_MAX}
            autoComplete="off"
            dir="auto"
            placeholder={t("settings.deliveryApps.namePlaceholder")}
            aria-invalid={nameInvalid || undefined}
            onChange={(event) =>
              setDraft((current) => ({ ...current, name: event.target.value }))
            }
          />
          {attempted && check.name ? (
            <FieldError>{t(check.name)}</FieldError>
          ) : null}
        </Field>
        <Field data-invalid={Boolean(check.commission) || undefined}>
          <FieldLabel htmlFor="sales-channel-commission">
            {t("settings.deliveryApps.commission")}
          </FieldLabel>
          <InputGroup>
            <InputGroupInput
              id="sales-channel-commission"
              value={draft.commission}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              aria-invalid={Boolean(check.commission) || undefined}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  commission: event.target.value,
                }))
              }
            />
            <InputGroupAddon align="inline-end">
              <InputGroupText>%</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
          {check.commission ? (
            <FieldError>{t(check.commission)}</FieldError>
          ) : null}
        </Field>
        <CustomerCombobox
          id="sales-channel-customer"
          value={draft.customerId}
          onChange={(customerId) =>
            setDraft((current) => ({ ...current, customerId }))
          }
          parties={parties.data ?? []}
          disabled={parties.isPending}
          label={t("settings.deliveryApps.customer")}
          placeholder={t("settings.deliveryApps.customerPlaceholder")}
          canAdd={can(user, "party_write")}
          description={
            draft.customerId
              ? undefined
              : t("settings.deliveryApps.ownRidersHint")
          }
        />
        <Field orientation="horizontal">
          <FieldLabel htmlFor="sales-channel-active">
            {t("settings.deliveryApps.active")}
          </FieldLabel>
          <Switch
            id="sales-channel-active"
            checked={draft.active}
            onCheckedChange={(active) =>
              setDraft((current) => ({ ...current, active }))
            }
          />
        </Field>
      </FieldGroup>
    </FormSheet>
  )
}
