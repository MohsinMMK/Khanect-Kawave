import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BookOpen01Icon,
  CheckmarkCircle02Icon,
  Link01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import {
  DATABASE_NEW_RECORD_ID,
  DatabaseNewProperties,
  DatabaseNewProperty,
  DatabaseNewRecordFooter,
  DatabaseNewRecordForm,
  DatabaseNewTitle,
} from "@/components/database/database-new-record"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { IconTile } from "@/components/icon-tile"
import { QueryGate } from "@/components/query-state"
import { RecordPage, RecordPageTabs } from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  useRecordAddMode,
  type SheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import {
  SheetLayoutMenu,
  SheetLayoutMenuItems,
} from "@/components/record-sheet-parts"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  DatabaseBarButton,
  DatabaseCellInput,
  DatabasePageBody,
  DatabasePropertyValue,
} from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FieldDescription } from "@/components/ui/field"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { useAddFormReplaced } from "@/hooks/use-add-form-replaced"
import { useIsMobile } from "@/hooks/use-mobile"
import { createAccount, fetchAccounts } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Account } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  DEFAULT_ACCOUNT_REPORT_GROUP,
  defaultReportGroup,
  reportGroupLabel,
  reportGroupsForNature,
} from "./account-report-groups"
import {
  ACCOUNT_VIEWS_STORAGE_KEY,
  DEFAULT_ACCOUNT_VIEWS,
  NATURES,
  accountColumns,
  natureLabel,
} from "./account-database"

function accountHref(id: string) {
  return `/accounting?view=accounts&account=${encodeURIComponent(id)}`
}

/**
 * One account over the register (`account=<id>`), in the shared database
 * peek (DESIGN.md "Database views") or, when the viewer chose Full page, in
 * place of the register: its page on the left, Details and Posting on the
 * right. The API never changes a saved account, so nothing here is
 * editable; the ⋯ menu holds the layout choice and the link. With `adding`
 * and no account yet, the same peek holds New account (the shared
 * new-record page, `database-new-record.tsx`); once saved it becomes that
 * account's page without closing.
 */
export function AccountPeek({
  accountId,
  onClose,
  sheetLayout,
  presentation = "drawer",
  onBack,
  ids,
  onSwitch,
  adding = false,
  onAdded,
  onBusyChange,
}: {
  accountId: string | undefined
  onClose: () => void
  /** The viewer's Drawer or Full page choice, held by the workspace. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the account when left out. */
  onBack?: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (accountId: string) => void
  /** Open on New account while no account is shown. */
  adding?: boolean
  /** New account saved this account: it becomes the account's page. */
  onAdded?: (accountId: string) => void
  /** Tells the workspace New account is saving, so it locks its tabs. */
  onBusyChange?: (busy: boolean) => void
}) {
  const accounts = useQuery({ queryKey: keys.accounts, queryFn: fetchAccounts })
  const record = useRecordAddMode({ recordId: accountId, adding })
  const add = useNewAccount({ onAdded: (id) => onAdded?.(id) })
  const addPending = add.pending
  useEffect(() => {
    onBusyChange?.(addPending)
  }, [addPending, onBusyChange])
  useEffect(() => () => onBusyChange?.(false), [onBusyChange])
  const current = accountId
    ? accounts.data?.find((account) => account.id === accountId)
    : undefined
  // A closing peek keeps what it showed until it has slid away.
  const [held, setHeld] = useState(current)
  if (current && current !== held) setHeld(current)
  // Only a closing peek falls back; a missing record shows as missing.
  const account = accountId ? current : held
  const page = presentation === "page"
  const exit = useDatabasePeekExit(record.open && !page)
  const shownId = accountId ?? held?.id

  // New account leaves once it has slid away; a saved account takes its
  // place in the same peek instead.
  const addGone = record.showAdd && !record.addMode && !exit.shown
  const { addClosed } = record
  const resetAdd = add.reset
  useEffect(() => {
    if (!addGone) return
    addClosed()
    resetAdd()
  }, [addGone, addClosed, resetAdd])
  useAddFormReplaced({
    recordId: accountId,
    addMode: record.addMode,
    saving: add.pending,
    reset: resetAdd,
  })

  const missing = (
    <QueryGate
      isPending={accounts.isPending}
      error={accounts.error}
      onRetry={() => void accounts.refetch()}
      recovery="This account could not be loaded. Check the connection and try again."
    >
      <NotAdded>This account is not in the chart of accounts.</NotAdded>
    </QueryGate>
  )

  // New account is a property page in the same peek a saved account opens
  // in, so saving turns it into that account's page without a jump.
  if (record.showAdd && exit.shown)
    return (
      <DatabasePeek
        label="New account"
        noun="account"
        currentId={DATABASE_NEW_RECORD_ID}
        // Nothing half-saved is left behind: the page stays while saving.
        onClose={() => {
          if (!add.pending) onClose()
        }}
        closeDisabled={add.pending}
        closing={exit.closing}
        dirty={add.dirty && !add.pending}
        footer={
          <DatabaseNewRecordFooter summary="For manual journals">
            {add.save}
          </DatabaseNewRecordFooter>
        }
      >
        <DatabaseNewRecordForm
          id={add.formId}
          title={add.title}
          onSubmit={add.onSubmit}
        >
          {add.properties}
        </DatabaseNewRecordForm>
      </DatabasePeek>
    )

  if (page)
    return (
      <RecordPage
        label="Account"
        onBack={onBack ?? onClose}
        headerActions={
          account ? (
            <AccountActionsMenu
              place="page"
              account={account}
              layout="page"
              showLayout={sheetLayout.showMenu}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : undefined
        }
        aside={
          account ? (
            <AccountSections key={account.id} account={account} layout="page" />
          ) : undefined
        }
      >
        <DatabasePageBody>
          {account ? (
            <>
              {/* The page title names the account; the heading is for
                  screen readers. */}
              <h1 className="sr-only">
                <bdi>{account.name}</bdi>
              </h1>
              <AccountPeekPage key={account.id} account={account} />
            </>
          ) : (
            missing
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !shownId) return null
  return (
    <DatabasePeek
      label={`${account?.name ?? "Account"}, account page`}
      noun="account"
      ids={ids}
      currentId={shownId}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={
        account ? (
          <AccountActionsMenu
            place="peek"
            account={account}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null
      }
    >
      {account ? (
        <AccountPeekPage
          key={account.id}
          account={account}
          sections={<AccountSections account={account} layout="sheet" />}
        />
      ) : (
        missing
      )}
    </DatabasePeek>
  )
}

/**
 * The account's page, like a Notion database page: its icon and name, then
 * the register's columns as properties, then the sections. The side peek
 * shows it whole; the full page shows the sections beside it.
 */
function AccountPeekPage({
  account,
  sections,
}: {
  account: Account
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        {/* A saved account's name is fixed: the API has no way to change it. */}
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={BookOpen01Icon} aria-hidden="true" />
            </IconTile>
          }
          value={account.name}
          label="Account name"
        />
        <AccountProperties account={account} />
      </div>
      {sections}
    </div>
  )
}

/**
 * The Accounts register's columns as the page's properties, in the open
 * view's order and names: hiding, renaming or moving one here changes the
 * table too. Every value only shows.
 */
function AccountProperties({ account }: { account: Account }) {
  const views = useDatabaseViews(
    ACCOUNT_VIEWS_STORAGE_KEY,
    DEFAULT_ACCOUNT_VIEWS,
    "nature"
  )
  const columns = useMemo(() => accountColumns(), [])
  return (
    <DatabaseProperties
      row={account}
      columns={columns}
      views={views}
      label="Account properties"
      idPrefix={`account-${account.id}`}
    />
  )
}

/**
 * The ⋯ menu of an account's page, the same in the side peek and on the
 * full page: how the account opens (Drawer or Full page) and its link. In
 * the peek it is the band's own button; on the full page it sits in the
 * header beside Drawer or Full page, which phones fold into this menu.
 */
function AccountActionsMenu({
  account,
  layout,
  showLayout,
  onLayoutChange,
  place,
}: {
  account: Account
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  /** The peek's band or the full page's header. */
  place: "peek" | "page"
}) {
  const isMobile = useIsMobile()
  const layoutInMenu = showLayout && (place === "peek" || isMobile)
  const menuLabel = `More for ${account.name}`
  return (
    <>
      {place === "page" && showLayout && !isMobile ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            place === "peek" ? (
              <DatabaseBarButton aria-label={menuLabel} />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={menuLabel}
              />
            )
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {layoutInMenu ? (
            <>
              <SheetLayoutMenuItems
                layout={layout}
                onLayoutChange={onLayoutChange}
              />
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuGroup>
            <DropdownMenuItem
              onClick={() => void copyRecordLink(accountHref(account.id))}
            >
              <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
              Copy link
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/**
 * The account's section tabs: its Details and how it Posts. The full page
 * shows them beside its page.
 */
function AccountSections({
  account,
  layout,
}: {
  account: Account
  layout: "sheet" | "page"
}) {
  const [section, setSection] = useState("details")
  const list = (
    <TabsList variant="scroll" aria-label="Account sections">
      <TabsTrigger value="details">
        <HugeiconsIcon icon={BookOpen01Icon} aria-hidden="true" />
        Details
      </TabsTrigger>
      <TabsTrigger value="posting">
        <HugeiconsIcon icon={CheckmarkCircle02Icon} aria-hidden="true" />
        Posting
      </TabsTrigger>
    </TabsList>
  )
  const spacing = layout === "page" ? "mt-0" : "mt-2"
  return (
    <Tabs value={section} onValueChange={setSection} className="min-w-0">
      <RecordPageTabs layout={layout} list={list}>
        <TabsContent value="details" className={spacing}>
          <RecordSections>
            <AccountDetails account={account} />
          </RecordSections>
        </TabsContent>
        <TabsContent value="posting" className={spacing}>
          <RecordSections>
            <AccountPosting account={account} />
          </RecordSections>
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
  )
}

function AccountDetails({ account }: { account: Account }) {
  return (
    <RecordSection title="Details">
      <RecordRow label="Code">
        <bdi dir="ltr">{account.code}</bdi>
      </RecordRow>
      <RecordRow label="Name">{account.name}</RecordRow>
      <RecordRow label="Nature">{natureLabel(account.nature)}</RecordRow>
      <RecordRow label="Report group">
        {reportGroupLabel(account.report_group) || <NotAdded />}
      </RecordRow>
      <RecordRow label="Purpose">
        {account.account_purpose || <NotAdded />}
      </RecordRow>
    </RecordSection>
  )
}

function AccountPosting({ account }: { account: Account }) {
  return (
    <RecordSection title="Posting">
      <RecordRow label="Status">
        {account.is_active ? "Active" : "Inactive"}
      </RecordRow>
      <RecordRow label="Manual journals">
        {account.manual_posting_allowed ? "Allowed" : "Not allowed"}
      </RecordRow>
      <RecordRow label="Control account">
        {account.is_control
          ? "Yes, kept by the system from sales, purchases and payments"
          : "No"}
      </RecordRow>
      <RecordRow label="Created by">
        {account.is_system ? "Kawave" : "Your shop"}
      </RecordRow>
    </RecordSection>
  )
}

const NEW_ACCOUNT_FORM_ID = "new-account"

/**
 * New account's draft for the shared new-record page: the name as the
 * page's title, then code, nature, report group and purpose, one property
 * each. Save account sends it once; the saved account joins the chart at
 * once and `onAdded` turns the page into its own.
 */
function useNewAccount({ onAdded }: { onAdded: (accountId: string) => void }) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const [code, setCode] = useState("")
  const [name, setName] = useState("")
  const [nature, setNature] = useState("expense")
  const [reportGroup, setReportGroup] = useState<string>(
    DEFAULT_ACCOUNT_REPORT_GROUP
  )
  const [purpose, setPurpose] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A second Enter can land before `pending` re-renders; the ref stops it
  // from creating the account twice.
  const saving = useRef(false)

  function reset() {
    setCode("")
    setName("")
    setNature("expense")
    setReportGroup(DEFAULT_ACCOUNT_REPORT_GROUP)
    setPurpose("")
    setError(null)
  }

  async function save() {
    if (saving.current) return
    saving.current = true
    setError(null)
    setPending(true)
    try {
      const account = await businessAction(() =>
        createAccount({
          code: code.trim(),
          name: name.trim(),
          nature,
          report_group: reportGroup,
          account_purpose: purpose.trim(),
        })
      )
      // The account's page reads the list: it shows at once, then refreshes.
      queryClient.setQueryData<Account[]>(keys.accounts, (rows) =>
        rows ? [...rows, account] : rows
      )
      void queryClient.invalidateQueries({ queryKey: keys.accounts })
      reset()
      // The register says "Account saved." as the page becomes the account's.
      onAdded(account.id)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      saving.current = false
      setPending(false)
    }
  }

  const dirty = Boolean(
    code.trim() ||
    name.trim() ||
    purpose.trim() ||
    nature !== "expense" ||
    reportGroup !== DEFAULT_ACCOUNT_REPORT_GROUP
  )

  return {
    formId: NEW_ACCOUNT_FORM_ID,
    pending,
    dirty,
    reset,
    onSubmit: (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      void save()
    },
    title: (
      <DatabaseNewTitle
        id="acc-name"
        icon={BookOpen01Icon}
        label="Name"
        placeholder="Account name"
        value={name}
        onChange={setName}
        disabled={pending}
      />
    ),
    properties: (
      <>
        <DatabaseNewProperties label="Account details">
          <DatabaseNewProperty label="Code" htmlFor="acc-code">
            <DatabasePropertyValue>
              <DatabaseCellInput
                id="acc-code"
                value={code}
                dir="ltr"
                placeholder="Empty"
                disabled={pending}
                onChange={(event) => setCode(event.target.value)}
              />
            </DatabasePropertyValue>
          </DatabaseNewProperty>
          <DatabaseNewProperty label="Nature" htmlFor="acc-nature">
            <AppSelect
              id="acc-nature"
              value={nature}
              onChange={(next) => {
                if (!next) return
                setNature(next)
                setReportGroup(defaultReportGroup(next))
              }}
              placeholder="Choose nature"
              options={NATURES.map((value) => ({
                value,
                label: natureLabel(value),
              }))}
              disabled={pending}
            />
          </DatabaseNewProperty>
          <DatabaseNewProperty label="Report group" htmlFor="acc-group">
            <AppSelect
              id="acc-group"
              value={reportGroup}
              onChange={(next) => {
                if (next) setReportGroup(next)
              }}
              placeholder="Choose report group"
              options={reportGroupsForNature(nature).map(
                ({ value, label }) => ({ value, label })
              )}
              disabled={pending}
            />
          </DatabaseNewProperty>
          <DatabaseNewProperty label="Purpose" htmlFor="acc-purpose">
            <DatabasePropertyValue>
              <DatabaseCellInput
                id="acc-purpose"
                value={purpose}
                dir="ltr"
                placeholder="Empty"
                disabled={pending}
                aria-describedby="acc-purpose-hint"
                onChange={(event) => setPurpose(event.target.value)}
              />
            </DatabasePropertyValue>
            <FieldDescription id="acc-purpose-hint">
              Use a unique purpose, such as utilities. Day-to-day expenses
              already go to Operating expenses.
            </FieldDescription>
          </DatabaseNewProperty>
        </DatabaseNewProperties>
        {error ? (
          <div className="flex flex-col gap-3 ps-6">
            <Alert variant="destructive">
              <AlertTitle>Not saved</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          </div>
        ) : null}
      </>
    ),
    save: (
      <Button type="submit" form={NEW_ACCOUNT_FORM_ID} disabled={pending}>
        {pending ? "Saving…" : "Save account"}
      </Button>
    ),
  }
}
