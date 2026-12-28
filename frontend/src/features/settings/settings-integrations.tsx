import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs"
import { AppsTab, type AppTask } from "@/features/integrations/apps-tab"
import {
  IncomingTab,
  type IncomingTask,
} from "@/features/integrations/incoming-tab"
import { integrationsQuery } from "@/features/integrations/integrations-api"
import { useOneSheet } from "@/features/integrations/use-integrations"
import {
  WebhooksTab,
  type WebhookTask,
} from "@/features/integrations/webhooks-tab"
import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"
import { SettingsDataGate, SettingsEmpty } from "./settings-states"

const TABS = ["keys", "webhooks", "incoming", "apps"] as const
type Tab = (typeof TABS)[number]

/**
 * Settings › Integrations (`docs/specs/integrations.md`), for the owner
 * alone: what other applications may read, what Kawave tells them and what
 * they tell the shop. The page's one primary action follows the tab.
 */
export function SettingsIntegrationsSection() {
  const t = useT()
  const page = useQuery(integrationsQuery())
  const [tab, setTab] = useState<Tab>("keys")
  const keySheet = useOneSheet<AppTask>()
  const appSheet = useOneSheet<AppTask>()
  const webhookSheet = useOneSheet<WebhookTask>()
  const incomingSheet = useOneSheet<IncomingTask>()
  const ready = page.data?.webhooks_ready ?? false
  const add = {
    keys: {
      label: t("settings.integrations.keys.add"),
      onClick: () => keySheet.show({ app: null, to: "edit" }),
    },
    apps: {
      label: t("settings.integrations.apps.add"),
      onClick: () => appSheet.show({ app: null, to: "edit" }),
    },
    webhooks: ready
      ? {
          label: t("settings.integrations.webhooks.add"),
          onClick: () => webhookSheet.show({ webhook: null, to: "edit" }),
        }
      : null,
    incoming: ready
      ? {
          label: t("settings.integrations.incoming.add"),
          onClick: () => incomingSheet.show({ hook: null, to: "edit" }),
        }
      : null,
  }[tab]
  const notReady = (
    <SettingsEmpty>{t("settings.integrations.notReady")}</SettingsEmpty>
  )

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="integrations-heading"
    >
      <SectionHeader
        section="integrations"
        id="integrations-heading"
        title={t("settings.section.integrations")}
        primaryAction={page.isSuccess ? add : null}
      />
      <SettingsDataGate
        isPending={page.isPending}
        // A later read that fails keeps the page: a sheet may be showing a
        // secret nobody can read again.
        error={page.data ? null : page.error}
        onRetry={() => void page.refetch()}
        isRetrying={page.isFetching}
      >
        {page.data ? (
          <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)}>
            <TabsList
              variant="scroll"
              aria-label={t("settings.integrations.tabs")}
            >
              {TABS.map((value) => (
                <TabsTab key={value} value={value}>
                  {t(`settings.integrations.tab.${value}`)}
                </TabsTab>
              ))}
            </TabsList>
            <TabsPanel value="keys">
              <AppsTab
                kind="key"
                apps={page.data.apps}
                apiUrl={page.data.api_url}
                sheet={keySheet}
              />
            </TabsPanel>
            <TabsPanel value="webhooks">
              {ready || page.data.webhooks.length ? (
                <WebhooksTab page={page.data} sheet={webhookSheet} />
              ) : (
                notReady
              )}
            </TabsPanel>
            <TabsPanel value="incoming">
              {ready || page.data.incoming.length ? (
                <IncomingTab hooks={page.data.incoming} sheet={incomingSheet} />
              ) : (
                notReady
              )}
            </TabsPanel>
            <TabsPanel value="apps">
              <AppsTab
                kind="client"
                apps={page.data.apps}
                apiUrl={page.data.api_url}
                sheet={appSheet}
              />
            </TabsPanel>
          </Tabs>
        ) : null}
      </SettingsDataGate>
    </section>
  )
}
