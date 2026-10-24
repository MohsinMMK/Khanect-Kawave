import {
  Alert02Icon,
  Cancel01Icon,
  InformationCircleIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import type { AppearanceLanguage } from "@/lib/appearance"
import { apiRequest } from "@/lib/http"
import { useLanguage, useT } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { shopTimeZone } from "@/lib/shop-location"

type ShopNotice = {
  announcement_id: string
  kind: "news" | "maintenance" | "problem"
  title_en: string
  body_en: string
  title_ar: string
  body_ar: string
  starts_at: string
  ends_at: string | null
  dismissible: boolean
}

type ShopNotices = {
  notices: ShopNotice[]
  maintenance: { starts_at: string; ends_at: string; active: boolean } | null
}

const NOTICES_REFRESH_MS = 5 * 60_000

const fetchShopNotices = (signal?: AbortSignal) =>
  apiRequest<ShopNotices>("GET", "/api/announcements", { signal })

const dismissShopNotice = (announcementId: string) =>
  apiRequest<void>(
    "POST",
    `/api/announcements/${encodeURIComponent(announcementId)}/dismiss`
  )

function when(instant: string, language: AppearanceLanguage): string {
  return new Date(instant).toLocaleString(
    language === "ar" ? "ar-QA-u-nu-latn" : "en-GB",
    {
      timeZone: shopTimeZone(),
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }
  )
}

/** The notice in the shop's language; Arabic falls back to English. */
function noticeWords(notice: ShopNotice, language: AppearanceLanguage) {
  return language === "ar" && notice.title_ar
    ? { title: notice.title_ar, body: notice.body_ar, lang: "ar" }
    : { title: notice.title_en, body: notice.body_en, lang: "en" }
}

/**
 * Kawave's notices at the top of every shop page: a maintenance window
 * from the Console, then the Console's announcements for this shop. Staff
 * hide a dismissible notice for themself. Nothing shows while none apply,
 * and a failed read stays quiet.
 */
export function ShopNoticesBar() {
  const t = useT()
  const language = useLanguage()
  const queryClient = useQueryClient()
  const notices = useQuery({
    queryKey: keys.shopNotices,
    queryFn: ({ signal }) => fetchShopNotices(signal),
    refetchInterval: NOTICES_REFRESH_MS,
    retry: false,
  })
  const dismiss = useMutation({
    mutationFn: dismissShopNotice,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: keys.shopNotices }),
  })
  const maintenance = notices.data?.maintenance ?? null
  const shown = notices.data?.notices ?? []
  if (!maintenance && shown.length === 0) return null

  return (
    <div className="no-print mb-6 flex min-w-0 flex-col gap-3">
      {maintenance ? (
        <Alert variant="warning" role="status">
          <HugeiconsIcon icon={Wrench01Icon} aria-hidden="true" />
          <AlertTitle>
            {t(
              maintenance.active
                ? "shell.maintenance.now"
                : "shell.maintenance.soon"
            )}
          </AlertTitle>
          <AlertDescription>
            {t(
              maintenance.active
                ? "shell.maintenance.nowDetail"
                : "shell.maintenance.soonDetail",
              {
                start: when(maintenance.starts_at, language),
                end: when(maintenance.ends_at, language),
              }
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {shown.map((notice) => {
        const words = noticeWords(notice, language)
        return (
          <Alert
            key={notice.announcement_id}
            variant={notice.kind === "news" ? "default" : "warning"}
            role="status"
            lang={words.lang}
          >
            <HugeiconsIcon
              icon={
                notice.kind === "news"
                  ? InformationCircleIcon
                  : notice.kind === "problem"
                    ? Alert02Icon
                    : Wrench01Icon
              }
              aria-hidden="true"
            />
            <AlertTitle>{words.title}</AlertTitle>
            {words.body ? (
              <AlertDescription className="whitespace-pre-line">
                {words.body}
              </AlertDescription>
            ) : null}
            {notice.dismissible ? (
              <AlertAction>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("shell.notice.hide", { title: words.title })}
                  disabled={dismiss.isPending}
                  onClick={() => dismiss.mutate(notice.announcement_id)}
                >
                  <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                </Button>
              </AlertAction>
            ) : null}
          </Alert>
        )
      })}
    </div>
  )
}
