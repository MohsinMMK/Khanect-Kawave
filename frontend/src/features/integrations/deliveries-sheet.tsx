import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import { FormSheet } from "@/components/form-sheet"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { errorMessage } from "@/features/settings/settings-model"
import {
  SettingsDataGate,
  SettingsEmpty,
} from "@/features/settings/settings-states"
import { useT } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"
import { useBusinessAction } from "@/lib/use-business-action"

import { MessageBody } from "./integration-parts"
import {
  deliveriesQuery,
  deliveryQuery,
  isMoving,
  sendAgain,
  type Delivery,
  type Webhook,
} from "./integrations-api"
import { eventLabel, problemLabel, shopMoment } from "./integrations-model"
import { MessageList } from "./message-list"
import { useReload, type OneSheet } from "./use-integrations"

/** What Kawave sent to one webhook, and what came back. */
export function DeliveriesSheet<Task>({
  open,
  webhook,
  sheet,
}: {
  open: boolean
  webhook: Webhook
  sheet: OneSheet<Task>
}) {
  const t = useT()
  const deliveries = useQuery({
    ...deliveriesQuery(webhook.endpoint_id),
    enabled: open,
  })
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) sheet.close()
      }}
      onCloseComplete={sheet.closed}
      title={t("settings.integrations.webhooks.deliveriesOf", {
        name: webhook.name,
      })}
      size="lg"
      footer={null}
    >
      <SettingsDataGate
        isPending={deliveries.isPending}
        error={deliveries.error}
        onRetry={() => void deliveries.refetch()}
        isRetrying={deliveries.isFetching}
      >
        {deliveries.data?.length ? (
          <MessageList
            label={t("settings.integrations.webhooks.deliveries")}
            rows={deliveries.data.map((delivery) => ({
              id: delivery.delivery_id,
              title: (
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate">
                    {eventLabel(delivery.event_type, t)}
                  </span>
                  <StatusBadge status={delivery.status} />
                </span>
              ),
              description: <DeliveryFacts delivery={delivery} />,
              details: () => (
                <DeliveryBody
                  delivery={delivery}
                  canSend={webhook.status === "on"}
                />
              ),
            }))}
          />
        ) : (
          <SettingsEmpty>
            {t("settings.integrations.webhooks.deliveriesEmpty")}
          </SettingsEmpty>
        )}
      </SettingsDataGate>
    </FormSheet>
  )
}

const TONES = {
  waiting: "warning",
  sending: "info",
  sent: "success",
  failed: "error",
} as const

function StatusBadge({ status }: { status: Delivery["status"] }) {
  const t = useT()
  return (
    <Badge variant={TONES[status]}>
      {t(`settings.integrations.status.${status}`)}
    </Badge>
  )
}

function DeliveryFacts({ delivery }: { delivery: Delivery }) {
  const t = useT()
  const facts = [
    shopMoment(delivery.created_at),
    delivery.response_status &&
      t("settings.integrations.webhooks.answerStatus", {
        status: delivery.response_status,
      }),
    delivery.problem && problemLabel(delivery.problem, t),
    delivery.attempts > 1 &&
      t("settings.integrations.webhooks.tries", { count: delivery.attempts }),
    delivery.next_try_at &&
      delivery.attempts > 0 &&
      t("settings.integrations.webhooks.nextTry", {
        date: shopMoment(delivery.next_try_at),
      }),
  ]
  return facts.filter(Boolean).join(" · ")
}

function DeliveryBody({
  delivery,
  canSend,
}: {
  delivery: Delivery
  canSend: boolean
}) {
  const t = useT()
  const pinned = useBusinessAction()
  const reload = useReload()
  const detail = useQuery(deliveryQuery(delivery))
  const [pending, setPending] = useState(false)

  async function again() {
    setPending(true)
    try {
      await pinned(() => sendAgain(delivery.delivery_id))
      pinned(reload)
    } catch (error) {
      toast.error(t("settings.integrations.status.failed"), {
        description: errorMessage(error),
      })
    } finally {
      setPending(false)
    }
  }

  return (
    <SettingsDataGate
      isPending={detail.isPending}
      error={detail.error}
      onRetry={() => void detail.refetch()}
      isRetrying={detail.isFetching}
      rows={1}
    >
      <div className="flex flex-col gap-3 pt-2">
        {detail.data?.body ? (
          <MessageBody
            title={t("settings.integrations.webhooks.body")}
            body={detail.data.body}
          />
        ) : null}
        {detail.data?.response_text ? (
          <MessageBody
            title={t("settings.integrations.webhooks.answer")}
            body={detail.data.response_text}
          />
        ) : null}
        {canSend && !isMoving(delivery) ? (
          <Button
            type="button"
            variant="outline"
            className="self-start"
            disabled={pending}
            onClick={() => void again()}
          >
            {pending ? (
              <Spinner data-icon="inline-start" aria-hidden="true" />
            ) : null}
            {t("settings.integrations.webhooks.sendAgain")}
          </Button>
        ) : null}
      </div>
    </SettingsDataGate>
  )
}
