import { Megaphone01Icon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useId, useState } from "react"
import { toast } from "@/lib/toast"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { StatusDot, TextCell } from "@/components/register-cells"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from "@/components/ui/combobox"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { COUNTRIES, countryByCode, countryMatches } from "@/lib/countries"
import type { MessageKey } from "@/lib/i18n/i18n"
import { characterCount, hasControlCharacter } from "@/lib/profile-api"
import { STALE } from "@/lib/query-policy"
import { shopWallToUtc } from "@/lib/qatar"
import type { StatusTone } from "@/lib/status-tones"

import {
  CONSOLE_NOTICE_AUDIENCES,
  CONSOLE_NOTICE_BODY_MAX_CHARS,
  CONSOLE_NOTICE_KINDS,
  CONSOLE_NOTICE_TITLE_MAX_CHARS,
  consoleGone,
  consoleKeys,
  createConsoleAnnouncement,
  endConsoleAnnouncement,
  fetchConsoleAnnouncements,
  fetchConsoleShops,
  type ConsoleAnnouncement,
  type ConsoleAnnouncementWrite,
  type ConsoleNoticeAudience,
  type ConsoleNoticeKind,
  type ConsoleOperator,
  type ConsoleTableAction,
} from "./console-api"
import {
  formatConsoleDateTime,
  formatConsoleNumber,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { useConsoleDownload } from "./use-console-download"
import { useConsoleEnded } from "./console-session"
import {
  ConsoleActionDialog,
  ConsoleActionSheet,
  type ConsoleActionWords,
} from "./console-action"
import { useNow } from "./use-now"
import { TablePager } from "@/components/table-pager"
import { useTablePaging } from "@/lib/register-state"

const DAY_MS = 86_400_000
/** Matches `START_LIMIT_DAYS` in `auth/console/announcements.rs`. */
const START_LIMIT_DAYS = 90
const SHOPS_MAX = 500
const COUNTRY_CODES = COUNTRIES.map((country) => country.code)

const KIND_KEYS = {
  news: "console.notices.kind.news",
  maintenance: "console.notices.kind.maintenance",
  problem: "console.notices.kind.problem",
} as const satisfies Record<ConsoleNoticeKind, MessageKey>

const AUDIENCE_KEYS = {
  all: "console.notices.audience.all",
  shops: "console.notices.audience.shops",
  country: "console.notices.audience.country",
} as const satisfies Record<ConsoleNoticeAudience, MessageKey>

type NoticeStatus = "scheduled" | "showing" | "ended"

const STATUS_KEYS = {
  scheduled: "console.notices.status.scheduled",
  showing: "console.notices.status.showing",
  ended: "console.notices.status.ended",
} as const satisfies Record<NoticeStatus, MessageKey>

const STATUS_TONE = {
  scheduled: "primary",
  showing: "success",
  ended: "muted",
} as const satisfies Record<NoticeStatus, StatusTone>

const SHARED_WORDS = {
  reason: "console.approve.reason",
  reasonRequired: "console.person.reasonRequired",
  pending: "console.saving",
  failed: "console.person.failed",
} as const

const CREATE_WORDS = {
  ...SHARED_WORDS,
  title: "console.notices.create.title",
  description: "console.notices.create.description",
  submit: "console.notices.create.submit",
} as const satisfies ConsoleActionWords

const END_WORDS = {
  ...SHARED_WORDS,
  title: "console.notices.end.title",
  description: "console.notices.end.description",
  submit: "console.notices.end.submit",
  destructive: true,
} as const satisfies ConsoleActionWords

function noticeStatus(notice: ConsoleAnnouncement, now: number): NoticeStatus {
  if (notice.ended_at) return "ended"
  if (notice.ends_at && Date.parse(notice.ends_at) <= now) return "ended"
  if (Date.parse(notice.starts_at) > now) return "scheduled"
  return "showing"
}

type NoticeRow = ConsoleAnnouncement & { id: string }

/**
 * Console › Announcements: notices shown to shop staff at the top of the
 * shop, to every shop, chosen shops or one country, in English and Arabic.
 * A Super admin adds one or ends it early; ended notices stay listed.
 */
export function ConsoleAnnouncements({
  operator,
}: {
  operator: ConsoleOperator
}) {
  const words = useConsoleWords()
  const { t, language } = words
  const now = useNow()
  const ended = useConsoleEnded()
  const canChange = operator.role === "super_admin"
  const [creating, setCreating] = useState(false)
  const [ending, setEnding] = useState<ConsoleAnnouncement | null>(null)
  const notices = useQuery({
    queryKey: consoleKeys.announcements,
    queryFn: ({ signal }) => fetchConsoleAnnouncements(signal),
    retry: false,
  })
  const gone = consoleGone(notices.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])

  const when = (instant: string) =>
    formatConsoleDateTime(instant, language, operator.time_zone)
  const rows: NoticeRow[] = (notices.data?.announcements ?? []).map(
    (notice) => ({ ...notice, id: notice.announcement_id })
  )
  const paging = useTablePaging({
    rows,
    storageKey: "kawave.console.announcements",
  })
  const { area: pagingArea } = paging
  const columns: RecordsTableColumn<NoticeRow>[] = [
    {
      id: "title",
      header: t("console.notices.notice"),
      width: "identity",
      cell: (notice) => (
        <span className="flex min-w-0 items-center gap-2">
          <TextCell
            value={
              language === "ar" && notice.title_ar
                ? notice.title_ar
                : notice.title_en
            }
          />
          <Badge variant={notice.kind === "news" ? "secondary" : "warning"}>
            {t(KIND_KEYS[notice.kind])}
          </Badge>
        </span>
      ),
    },
    {
      id: "audience",
      header: t("console.notices.audience"),
      cell: (notice) => audienceText(notice, words),
    },
    {
      id: "window",
      header: t("console.notices.window"),
      hideOnMobile: true,
      wrap: true,
      cell: (notice) =>
        notice.ends_at
          ? t("console.notices.windowRange", {
              start: when(notice.starts_at),
              end: when(notice.ends_at),
            })
          : t("console.notices.windowOpen", { start: when(notice.starts_at) }),
    },
    {
      id: "status",
      header: t("console.notices.status"),
      kind: "status",
      cell: (notice) => {
        const status = noticeStatus(notice, now)
        return (
          <StatusDot tone={STATUS_TONE[status]}>
            {t(STATUS_KEYS[status])}
          </StatusDot>
        )
      },
    },
    {
      id: "dismissed",
      header: t("console.notices.dismissed"),
      numeric: true,
      hideOnMobile: true,
      cell: (notice) =>
        notice.dismissible
          ? formatConsoleNumber(notice.dismissed, language)
          : "",
    },
  ]

  const download = useConsoleDownload({
    name: "Console announcements",
    columns,
    rows,
  })

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title={t("console.nav.announcements")}
        titleIcon={Megaphone01Icon}
        moreLabel={t("console.notices.more")}
        moreActions={[
          download,
          {
            label: t("console.notices.refresh"),
            onSelect: () => void notices.refetch(),
          },
        ]}
        primaryAction={
          canChange
            ? {
                label: t("console.notices.new"),
                shortLabel: t("console.notices.newShort"),
                disabled: !notices.data,
                onClick: () => setCreating(true),
              }
            : null
        }
      />
      {notices.isPending || gone ? (
        <LoadingBlock label={t("console.notices.loading")} />
      ) : notices.isError ? (
        <ErrorAlert
          error={notices.error}
          title={t("console.notices.loadFailed")}
          onRetry={() => void notices.refetch()}
          isRetrying={notices.isFetching}
        />
      ) : (
        <div ref={pagingArea} className="flex flex-col">
          <RecordsTable
            density="register"
            rows={paging.rows}
            columns={columns}
            caption={t("console.notices.caption")}
            emptyTitle={t("console.notices.empty")}
            emptyKind={canChange ? "nothing-yet" : "read-only"}
            pinFirstColumn
            rowActions={
              canChange
                ? (notice) =>
                    noticeStatus(notice, now) === "ended" ? null : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={t("console.notices.end.label", {
                          title: notice.title_en,
                        })}
                        onClick={() => setEnding(notice)}
                      >
                        {t("console.notices.end.action")}
                      </Button>
                    )
                : undefined
            }
            pager={<TablePager {...paging.pager} />}
          />
        </div>
      )}
      <CreateDialog
        open={creating}
        timeZone={operator.time_zone}
        onClose={() => setCreating(false)}
      />
      <EndDialog notice={ending} onClose={() => setEnding(null)} />
    </div>
  )
}

function audienceText(notice: ConsoleAnnouncement, { t }: ConsoleWords) {
  if (notice.audience === "shops")
    return t(
      notice.business_ids.length === 1
        ? "console.notices.shopsOne"
        : "console.notices.shopsMany",
      { count: notice.business_ids.length }
    )
  if (notice.audience === "country" && notice.country_code)
    return countryByCode(notice.country_code)?.name ?? notice.country_code
  return t(AUDIENCE_KEYS.all)
}

function useRefreshNotices() {
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({ queryKey: consoleKeys.announcements })
}

type NoticeForm = {
  kind: ConsoleNoticeKind
  audience: ConsoleNoticeAudience
  shops: string[]
  country: string | null
  title_en: string
  body_en: string
  title_ar: string
  body_ar: string
  starts: string
  ends: string
  dismissible: boolean
}

const EMPTY_FORM: NoticeForm = {
  kind: "news",
  audience: "all",
  shops: [],
  country: null,
  title_en: "",
  body_en: "",
  title_ar: "",
  body_ar: "",
  starts: "",
  ends: "",
  dismissible: true,
}

type Problem =
  | "shops"
  | "country"
  | "title_en"
  | "body_en"
  | "title_ar"
  | "body_ar"
  | "window"
type Problems = Partial<Record<Problem, string>>

function instantOf(wall: string, timeZone: string): string | null {
  try {
    return shopWallToUtc(wall, timeZone)
  } catch {
    return null
  }
}

/**
 * A new notice: its kind, who sees it, the words in English (and Arabic
 * when the shop reads Arabic), when it shows and whether staff can hide it.
 * Times are in the operator's time zone; an empty start is now and an
 * empty end keeps it showing until it is ended.
 */
function CreateDialog({
  open,
  timeZone,
  onClose,
}: {
  open: boolean
  timeZone: string
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const refresh = useRefreshNotices()
  const id = useId().replace(/[^\w-]/g, "")
  const anchor = useComboboxAnchor()
  const [form, setForm] = useState(EMPTY_FORM)
  const [wasOpen, setWasOpen] = useState(open)
  const [problems, setProblems] = useState<Problems>({})
  const shops = useQuery({
    queryKey: consoleKeys.shops,
    queryFn: ({ signal }) => fetchConsoleShops(signal),
    enabled: open,
    staleTime: STALE.route,
  })
  const shopNames = new Map(
    (shops.data?.shops ?? []).map((shop) => [shop.business_id, shop.shop_name])
  )
  const shopIds = [...shopNames.keys()]
  // Each opening starts empty.
  let current = form
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      current = EMPTY_FORM
      setForm(current)
      setProblems({})
    }
  }
  const update = (patch: Partial<NoticeForm>) =>
    setForm((value) => ({ ...value, ...patch }))
  const clear = (key: Problem) =>
    setProblems((value) => ({ ...value, [key]: undefined }))

  function textProblem(
    value: string,
    max: number,
    required: boolean
  ): string | undefined {
    const text = value.trim()
    if (!text) return required ? t("console.notices.textRequired") : undefined
    if (characterCount(text) > max)
      return t("console.notices.textTooLong", { max })
    if (hasControlCharacter(text.replace(/\n/g, "")))
      return t("console.notices.textNotAllowed")
    return undefined
  }

  function windowProblem(): string | undefined {
    const start = current.starts ? instantOf(current.starts, timeZone) : null
    const end = current.ends ? instantOf(current.ends, timeZone) : null
    if ((current.starts && !start) || (current.ends && !end))
      return t("console.notices.windowInvalid")
    const startMs = start ? Date.parse(start) : Date.now()
    if (startMs > Date.now() + START_LIMIT_DAYS * DAY_MS)
      return t("console.notices.windowFar", { days: START_LIMIT_DAYS })
    if (end && Date.parse(end) <= startMs)
      return t("console.notices.windowOrder")
    return undefined
  }

  function check(): boolean {
    const next: Problems = {
      title_en: textProblem(
        current.title_en,
        CONSOLE_NOTICE_TITLE_MAX_CHARS,
        true
      ),
      body_en: textProblem(
        current.body_en,
        CONSOLE_NOTICE_BODY_MAX_CHARS,
        false
      ),
      title_ar: textProblem(
        current.title_ar,
        CONSOLE_NOTICE_TITLE_MAX_CHARS,
        false
      ),
      body_ar: textProblem(
        current.body_ar,
        CONSOLE_NOTICE_BODY_MAX_CHARS,
        false
      ),
      window: windowProblem(),
    }
    if (current.audience === "shops" && current.shops.length === 0)
      next.shops = t("console.notices.shopsRequired")
    else if (current.audience === "shops" && current.shops.length > SHOPS_MAX)
      next.shops = t("console.notices.shopsTooMany", { max: SHOPS_MAX })
    if (current.audience === "country" && !current.country)
      next.country = t("console.notices.countryRequired")
    if (!next.title_ar && current.body_ar.trim() && !current.title_ar.trim())
      next.title_ar = t("console.notices.arabicTitleRequired")
    setProblems(next)
    return Object.values(next).every((value) => !value)
  }

  async function run(action: ConsoleTableAction) {
    const write: ConsoleAnnouncementWrite = {
      kind: current.kind,
      audience: current.audience,
      business_ids: current.audience === "shops" ? current.shops : [],
      country_code: current.audience === "country" ? current.country : null,
      title_en: current.title_en.trim(),
      body_en: current.body_en.trim(),
      title_ar: current.title_ar.trim(),
      body_ar: current.body_ar.trim(),
      starts_at: current.starts ? instantOf(current.starts, timeZone) : null,
      ends_at: current.ends ? instantOf(current.ends, timeZone) : null,
      dismissible: current.dismissible,
    }
    await createConsoleAnnouncement(write, action)
    toast.success(t("console.notices.create.done"))
    onClose()
    await refresh()
  }

  const textField = (
    key: "title_en" | "body_en" | "title_ar" | "body_ar",
    label: MessageKey,
    multiline: boolean
  ) => {
    const fieldId = `${id}-${key}`
    const problem = problems[key]
    const shared = {
      id: fieldId,
      value: current[key],
      dir: key.endsWith("_ar") ? ("rtl" as const) : ("ltr" as const),
      lang: key.endsWith("_ar") ? "ar" : "en",
      "aria-invalid": problem ? true : undefined,
      "aria-describedby": problem ? `${fieldId}-error` : undefined,
    }
    return (
      <Field data-invalid={problem ? true : undefined}>
        <FieldLabel htmlFor={fieldId}>{t(label)}</FieldLabel>
        {multiline ? (
          <Textarea
            {...shared}
            rows={3}
            onChange={(event) => {
              update({ [key]: event.target.value })
              clear(key)
            }}
          />
        ) : (
          <Input
            {...shared}
            autoComplete="off"
            onChange={(event) => {
              update({ [key]: event.target.value })
              clear(key)
            }}
          />
        )}
        <FieldError id={`${fieldId}-error`}>{problem}</FieldError>
      </Field>
    )
  }

  return (
    <ConsoleActionSheet
      icon={Megaphone01Icon}
      words={CREATE_WORDS}
      title={t(CREATE_WORDS.title)}
      description={t(CREATE_WORDS.description)}
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
      check={check}
      payload={current}
      fields={(locked) => (
        <fieldset disabled={locked} className="flex min-w-0 flex-col gap-6">
          <FieldGroup density="compact" layout="responsive-two-column">
            <Field>
              <FieldLabel htmlFor={`${id}-kind`}>
                {t("console.notices.kind")}
              </FieldLabel>
              <NativeSelect
                id={`${id}-kind`}
                value={current.kind}
                onChange={(event) =>
                  update({ kind: event.target.value as ConsoleNoticeKind })
                }
              >
                {CONSOLE_NOTICE_KINDS.map((kind) => (
                  <NativeSelectOption key={kind} value={kind}>
                    {t(KIND_KEYS[kind])}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-audience`}>
                {t("console.notices.audience")}
              </FieldLabel>
              <NativeSelect
                id={`${id}-audience`}
                value={current.audience}
                onChange={(event) => {
                  update({
                    audience: event.target.value as ConsoleNoticeAudience,
                  })
                  clear("shops")
                  clear("country")
                }}
              >
                {CONSOLE_NOTICE_AUDIENCES.map((audience) => (
                  <NativeSelectOption key={audience} value={audience}>
                    {t(AUDIENCE_KEYS[audience])}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </FieldGroup>
          {current.audience === "shops" ? (
            <Field data-invalid={problems.shops ? true : undefined}>
              <FieldLabel htmlFor={`${id}-shops`}>
                {t("console.notices.shops")}
              </FieldLabel>
              <Combobox<string, true>
                multiple
                autoHighlight
                items={shopIds}
                value={current.shops}
                onValueChange={(ids) => {
                  update({ shops: [...ids] })
                  clear("shops")
                }}
                itemToStringLabel={(shopId) => shopNames.get(shopId) ?? shopId}
                disabled={locked}
              >
                <ComboboxChips ref={anchor}>
                  <ComboboxValue>
                    {(ids: string[]) => (
                      <>
                        {ids.map((shopId) => (
                          <ComboboxChip key={shopId}>
                            {shopNames.get(shopId) ?? shopId}
                          </ComboboxChip>
                        ))}
                        <ComboboxChipsInput
                          id={`${id}-shops`}
                          placeholder={
                            ids.length ? "" : t("console.notices.shopsChoose")
                          }
                          aria-invalid={problems.shops ? true : undefined}
                          aria-describedby={
                            problems.shops ? `${id}-shops-error` : undefined
                          }
                        />
                      </>
                    )}
                  </ComboboxValue>
                </ComboboxChips>
                <ComboboxContent anchor={anchor}>
                  <ComboboxEmpty>
                    {shops.isPending
                      ? t("console.notices.shopsLoading")
                      : t("console.notices.shopsNone")}
                  </ComboboxEmpty>
                  <ComboboxList>
                    {(shopId: string) => (
                      <ComboboxItem key={shopId} value={shopId}>
                        {shopNames.get(shopId)}
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
              <FieldError id={`${id}-shops-error`}>{problems.shops}</FieldError>
            </Field>
          ) : null}
          {current.audience === "country" ? (
            <Field data-invalid={problems.country ? true : undefined}>
              <FieldLabel htmlFor={`${id}-country`}>
                {t("console.notices.country")}
              </FieldLabel>
              <Combobox<string>
                autoHighlight
                items={COUNTRY_CODES}
                value={current.country}
                onValueChange={(code) => {
                  update({ country: code })
                  clear("country")
                }}
                itemToStringLabel={(code) => countryByCode(code)?.name ?? code}
                filter={(code, search) => {
                  const entry = countryByCode(code)
                  return entry ? countryMatches(entry, search) : false
                }}
                disabled={locked}
              >
                <ComboboxInput
                  id={`${id}-country`}
                  placeholder={t("console.signup.countryChoose")}
                  className="w-full"
                  triggerLabel={t("console.notices.countryShow")}
                  aria-invalid={problems.country ? true : undefined}
                  aria-describedby={
                    problems.country ? `${id}-country-error` : undefined
                  }
                />
                <ComboboxContent>
                  <ComboboxEmpty>
                    {t("console.signup.countryNone")}
                  </ComboboxEmpty>
                  <ComboboxList>
                    {(code: string) => (
                      <ComboboxItem key={code} value={code}>
                        {countryByCode(code)?.name}
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
              <FieldError id={`${id}-country-error`}>
                {problems.country}
              </FieldError>
            </Field>
          ) : null}
          {textField("title_en", "console.notices.titleEn", false)}
          {textField("body_en", "console.notices.bodyEn", true)}
          {textField("title_ar", "console.notices.titleAr", false)}
          {textField("body_ar", "console.notices.bodyAr", true)}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field data-invalid={problems.window ? true : undefined}>
              <FieldLabel htmlFor={`${id}-starts`}>
                {t("console.notices.starts")}
              </FieldLabel>
              <Input
                id={`${id}-starts`}
                type="datetime-local"
                value={current.starts}
                aria-invalid={problems.window ? true : undefined}
                onChange={(event) => {
                  update({ starts: event.target.value })
                  clear("window")
                }}
              />
            </Field>
            <Field data-invalid={problems.window ? true : undefined}>
              <FieldLabel htmlFor={`${id}-ends`}>
                {t("console.notices.ends")}
              </FieldLabel>
              <Input
                id={`${id}-ends`}
                type="datetime-local"
                value={current.ends}
                aria-invalid={problems.window ? true : undefined}
                aria-describedby={
                  problems.window ? `${id}-window-error` : undefined
                }
                onChange={(event) => {
                  update({ ends: event.target.value })
                  clear("window")
                }}
              />
            </Field>
          </div>
          <FieldDescription>
            {t("console.notices.windowHint", { zone: timeZone })}
          </FieldDescription>
          <FieldError id={`${id}-window-error`}>{problems.window}</FieldError>
          <Field orientation="horizontal">
            <FieldLabel htmlFor={`${id}-dismissible`}>
              {t("console.notices.dismissible")}
            </FieldLabel>
            <Switch
              id={`${id}-dismissible`}
              checked={current.dismissible}
              onCheckedChange={(checked) => update({ dismissible: checked })}
            />
          </Field>
        </fieldset>
      )}
    />
  )
}

/** End a notice now; it stops showing and stays in the list. */
function EndDialog({
  notice,
  onClose,
}: {
  notice: ConsoleAnnouncement | null
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const refresh = useRefreshNotices()
  const title = notice?.title_en ?? ""

  async function run(action: ConsoleTableAction) {
    if (!notice) return
    await endConsoleAnnouncement(notice.announcement_id, action)
    toast.success(t("console.notices.end.done", { title }))
    onClose()
    await refresh()
  }

  return (
    <ConsoleActionDialog
      words={END_WORDS}
      title={t(END_WORDS.title, { title })}
      description={t(END_WORDS.description)}
      open={notice !== null}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
    />
  )
}
