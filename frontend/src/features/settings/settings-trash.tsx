import {
  AiMagicIcon,
  TextIcon,
  TruckDeliveryIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import {
  SettingsGroup,
  SettingsList,
  SettingsListIcon,
  SettingsListItem,
} from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useAuth } from "@/lib/auth"
import { newIdempotencyKey } from "@/lib/idempotency"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { formatShopDay } from "@/lib/shop-time"
import { toast } from "@/lib/toast"

import { SectionHeader } from "./settings-chrome"
import {
  fetchTrash,
  restoreTrashItem,
  SETTINGS_DATA_KEYS,
  type TrashItem,
  type TrashKind,
} from "./settings-data-api"
import { errorMessage } from "./settings-model"
import { SettingsDataGate } from "./settings-states"
import { settingsDataRetry } from "./settings-states-model"

const KIND_ICON: Record<TrashKind, typeof UserIcon> = {
  customer: UserIcon,
  supplier: TruckDeliveryIcon,
  custom_field: TextIcon,
  agent: AiMagicIcon,
}

const KIND_LABEL: Record<TrashKind, MessageKey> = {
  customer: "settings.trash.kind.customer",
  supplier: "settings.trash.kind.supplier",
  custom_field: "settings.trash.kind.customField",
  agent: "settings.trash.kind.agent",
}

/**
 * Settings › Trash (owner decision, 12 Dec 2026): archived customers,
 * suppliers, custom fields and agents, newest first, each with Restore.
 * Nothing is deleted for good from here and posted documents never come
 * here, so there is no Empty trash and no countdown.
 */
export function TrashSection() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const canRestore =
    user?.role === "owner" ||
    Boolean(user?.capabilities?.includes("business_configure"))
  const trash = useQuery({
    queryKey: SETTINGS_DATA_KEYS.trash,
    queryFn: fetchTrash,
    retry: settingsDataRetry,
  })
  const restore = useMutation({
    mutationFn: (item: TrashItem) =>
      restoreTrashItem(item, newIdempotencyKey("trash-restore")),
    onSuccess: async (_, item) => {
      toast.success(t("settings.trash.restored", { name: item.name }))
      await queryClient.invalidateQueries({
        queryKey: SETTINGS_DATA_KEYS.trash,
      })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })
  const items = [...(trash.data?.items ?? [])].sort((one, other) =>
    other.archived_at.localeCompare(one.archived_at)
  )
  return (
    <>
      <SectionHeader section="trash" title={t("settings.section.trash")} />
      <SettingsDataGate
        isPending={trash.isPending}
        error={trash.error}
        onRetry={() => void trash.refetch()}
        isRetrying={trash.isFetching}
      >
        <SettingsGroup title={t("settings.trash.inTrash")}>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("settings.trash.empty")}
            </p>
          ) : (
            <SettingsList>
              {items.map((item) => {
                const busy =
                  restore.isPending &&
                  restore.variables?.id === item.id &&
                  restore.variables.kind === item.kind
                return (
                  <SettingsListItem
                    key={`${item.kind}:${item.id}`}
                    media={
                      <SettingsListIcon>
                        <HugeiconsIcon icon={KIND_ICON[item.kind]} />
                      </SettingsListIcon>
                    }
                    title={
                      <span dir="auto">
                        {t("settings.trash.itemTitle", {
                          kind: t(KIND_LABEL[item.kind]),
                          name: item.name,
                        })}
                      </span>
                    }
                    description={[
                      item.archived_by_name,
                      formatShopDay(item.archived_at),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    actions={
                      canRestore ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={restore.isPending}
                          aria-busy={busy || undefined}
                          aria-label={t("settings.trash.restoreNamed", {
                            name: item.name,
                          })}
                          onClick={() => restore.mutate(item)}
                        >
                          {busy ? (
                            <Spinner
                              data-icon="inline-start"
                              aria-hidden="true"
                            />
                          ) : null}
                          {t("settings.trash.restore")}
                        </Button>
                      ) : null
                    }
                  />
                )
              })}
            </SettingsList>
          )}
        </SettingsGroup>
      </SettingsDataGate>
    </>
  )
}
