import { useCallback, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "@tanstack/react-router"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { profileQueryKeys } from "@/lib/profile-api"
import { businessQueryKey } from "@/lib/session-runtime"
import { useBusinessMutation } from "@/lib/use-business-mutation"
import { newIdempotencyKey } from "@/lib/idempotency"
import { useT } from "@/lib/i18n/i18n"
import {
  fetchBusinessConfiguration,
  saveBusinessConfiguration,
  type BusinessConfiguration,
  type BusinessConfigurationSettings,
  type ConfigurationCommand,
} from "@/lib/business-configuration"
import { keys } from "@/lib/query-keys"
import { readCurrentSession } from "@/lib/session-api"
import type { ShopSettings } from "@/lib/types"
import type { RouterContext } from "@/routes/__root"
import {
  ShopProfile,
  ShopProfileFrame,
  type ShopProfileSaver,
} from "./settings-shop"

/**
 * Re-read the signed-in session the way the setup wizard does after a save:
 * a fresh `keys.me` fetch through `readCurrentSession`. That adopts the user
 * without `beginCheck`, so a new business name updates the sidebar and a
 * name-only change does not advance the session epoch.
 */
function useRefreshSidebarName() {
  const router = useRouter()
  const workspaceClient = useQueryClient()
  return useCallback(async () => {
    const context = router.options.context as Partial<RouterContext>
    const authClient =
      context.authQueryClient ?? context.queryClient ?? workspaceClient
    await authClient.cancelQueries({ queryKey: keys.me })
    const user = await authClient.fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
    })
    if (!user) throw new Error("Please sign in again.")
    return user
  }, [router, workspaceClient])
}

/**
 * Publish a shop name only after the session read succeeds. A failed read
 * leaves the previous name unpublished so a later save can try again, and
 * does not enter the checking phase.
 */
function usePublishShopName(initialName: string) {
  const refreshSidebarName = useRefreshSidebarName()
  const published = useRef(initialName)
  const pending = useRef<string | null>(null)
  return useCallback(
    (name: string) => {
      if (name === published.current || name === pending.current) return
      pending.current = name
      void refreshSidebarName().then(
        () => {
          if (pending.current !== name) return
          published.current = name
          pending.current = null
        },
        () => {
          if (pending.current === name) pending.current = null
        }
      )
    },
    [refreshSidebarName]
  )
}

/**
 * Managed shops: Settings › Shop profile, saved through the versioned
 * business configuration (`PUT /api/business/onboarding`). Every state keeps
 * the page title and its phone back link.
 */
export function BusinessProfileSection({
  canConfigure,
}: {
  canConfigure: boolean
}) {
  const t = useT()
  const query = useQuery({
    queryKey: businessQueryKey(["business", "configuration"]),
    queryFn: ({ signal }) => fetchBusinessConfiguration(signal),
    enabled: canConfigure,
    retry: false,
  })
  if (!canConfigure)
    return (
      <ShopProfileFrame>
        <Alert>
          <AlertTitle>{t("settings.shop.ownerNeededTitle")}</AlertTitle>
          <AlertDescription>
            {t("settings.shop.ownerNeededDescription")}
          </AlertDescription>
        </Alert>
      </ShopProfileFrame>
    )
  if (query.isPending)
    return (
      <ShopProfileFrame>
        <LoadingBlock label={t("settings.shop.loading")} />
      </ShopProfileFrame>
    )
  if (query.isError)
    return (
      <ShopProfileFrame>
        <ErrorAlert
          error={query.error}
          title={t("settings.shop.unavailable")}
          onRetry={() => void query.refetch()}
        />
      </ShopProfileFrame>
    )
  return (
    <ManagedShopProfile
      initial={query.data}
      reload={async () => {
        const result = await query.refetch()
        if (!result.data || result.error)
          throw result.error ?? new Error(t("settings.shop.unavailableError"))
        return result.data
      }}
    />
  )
}

/**
 * One save sends only the changed name and contact fields with the expected
 * version and its own request key, so an uncertain save retries the
 * identical command and the server keeps every omitted field.
 */
function ManagedShopProfile({
  initial,
  reload,
}: {
  initial: BusinessConfiguration
  reload: () => Promise<BusinessConfiguration>
}) {
  const t = useT()
  const [saved, setSaved] = useState(initial)
  const client = useQueryClient()
  const publishShopName = usePublishShopName(initial.settings.shop_name)
  const mutation = useBusinessMutation({
    mutationFn: (command: ConfigurationCommand) =>
      saveBusinessConfiguration(command, false),
  })

  function adopt(result: BusinessConfiguration) {
    setSaved(result)
    client.setQueryData(businessQueryKey(["business", "configuration"]), result)
    void client.invalidateQueries({ queryKey: keys.settings })
  }

  const saver: ShopProfileSaver = {
    retriesUncertain: true,
    prepare: (changed) => {
      const command: ConfigurationCommand = {
        expected_version: saved.settings.configuration_version,
        idempotency_key: newIdempotencyKey("business-profile"),
        // Only the changed fields; the server keeps omitted ones.
        settings: changed,
      }
      return async () => {
        const result = await mutation.mutateAsync(command)
        if (result.business_id !== initial.business_id)
          throw new Error(t("settings.shop.otherShop"))
        adopt(result)
        void client.invalidateQueries({
          queryKey: profileQueryKeys.businesses(),
        })
        publishShopName(result.settings.shop_name)
        return result.settings
      }
    },
  }

  return (
    <ShopProfile
      saved={saved.settings}
      canEdit
      saver={saver}
      onLogoSaved={(result: ShopSettings) => {
        // The logo shares the configuration version with the other rows.
        adopt({
          ...saved,
          settings: {
            ...saved.settings,
            ...result,
          } as BusinessConfigurationSettings,
        })
        client.setQueryData(keys.settings, result)
      }}
      reload={async () => {
        const latest = await reload()
        setSaved(latest)
        publishShopName(latest.settings.shop_name)
      }}
    />
  )
}
