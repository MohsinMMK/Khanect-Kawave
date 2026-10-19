import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Activity01Icon,
  Book02Icon,
  Briefcase01Icon,
  Building03Icon,
  Calendar03Icon,
  Call02Icon,
  InformationCircleIcon,
  Location01Icon,
  Mail01Icon,
  MapsLocation01Icon,
  SmartPhone01Icon,
  UserCircleIcon,
  UserIcon,
  WhatsappIcon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { InlineField, type InlineEditor } from "@/components/inline-field"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordProfileColumns,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { RecordActionChips } from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  useSheetLayout,
} from "@/components/record-sheet-model"
import { type RegisterViewDefinition } from "@/components/register-view-tabs"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { fetchParty } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import {
  partyEmailProblem as emailProblem,
  partyEntityType,
  partyPhoneProblem as phoneProblem,
  type PartyCommercialProfile,
} from "@/lib/party-profile"
import { can } from "@/lib/permissions"
import { formatPhone } from "@/lib/phone-number"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { Party, PartyEntityType } from "@/lib/types"

import { PartyActivity } from "./party-activity"
import { PartyAccount } from "./party-statement"
import { PartySheetHeaderActions } from "./party-sheet-actions"
import { PartyProfileButton } from "./party-avatar"
import {
  mapLinkLabel,
  partyEmailChoices,
  partyPhoneChoices,
  telHref,
  whatsAppHref,
} from "./party-contact-links"
import { type PartyExtraContactField } from "./party-request"
import {
  ContactChip,
  EmailActions,
  EmailChip,
  ExtraContacts,
  MapActions,
  MapLinkText,
  MAX_EXTRA_CONTACTS,
  PhoneActions,
} from "./party-sheet-fields"
import {
  ENTITY_OPTIONS,
  parseTermsDays,
  profileProblem,
  termsLabel,
  usePartyFieldSave,
} from "./party-sheet-model"
import { useSupplierAdd } from "./supplier-add-form"

type SupplierSection = "details" | "activity" | "account"

type SupplierAction = "call" | "whatsapp" | "email"

/** The header's one-tap actions, in chip and + Action picker order. */
const SUPPLIER_ACTIONS: readonly RegisterViewDefinition<SupplierAction>[] = [
  {
    value: "call",
    label: "Call",
    description: "Phone their mobile",
    icon: Call02Icon,
  },
  {
    value: "whatsapp",
    label: "WhatsApp",
    description: "Message them on WhatsApp",
    icon: WhatsappIcon,
  },
  {
    value: "email",
    label: "Email",
    description: "Write from your mail app or Gmail",
    icon: Mail01Icon,
  },
]

const DEFAULT_SUPPLIER_ACTIONS: readonly SupplierAction[] =
  SUPPLIER_ACTIONS.map((action) => action.value)

const ROLE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "supplier", label: "Supplier only" },
  { value: "customer", label: "Also a customer" },
]

const ACTIONS_STORAGE_KEY = "kawave.suppliers.sheet-actions"

const LAYOUT_STORAGE_KEY = "kawave.suppliers.sheet-layout"

/**
 * Supplier profile over the register (`supplier=<id>`), laid out like the
 * customer sheet: the picture and name in the header, one-tap actions
 * (call, WhatsApp, email) under it, then Details, Activity and, for the
 * owner and accountant, Account. Each detail, payment terms and roles
 * included, is edited in place with a click, as on the customer sheet. The
 * header can switch between a drawer and a full-width
 * page that keeps the details on the left; phones always get a tall bottom
 * drawer. With `adding` and no supplier yet, the same sheet holds the add
 * form; once saved it becomes that supplier's profile without closing.
 */
export function SupplierSideSheet({
  partyId,
  row,
  onClose,
  adding = false,
  onAdded,
}: {
  partyId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: Party | undefined
  onClose: () => void
  /** Open on the add form while no supplier is shown. */
  adding?: boolean
  /** A supplier was added (or an existing record reused) from the add form. */
  onAdded?: (partyId: string) => void
}) {
  const addMode = adding && !partyId
  const add = useSupplierAdd({
    active: addMode,
    onCreated: (id) => onAdded?.(id),
  })
  const open = Boolean(partyId) || adding
  // A closing sheet keeps what it showed until it has slid away, so the add
  // form or profile never turns into something else on its way out.
  const [shownId, setShownId] = useState(partyId)
  if (partyId && partyId !== shownId) setShownId(partyId)
  const [addShown, setAddShown] = useState(addMode)
  if (addMode && !addShown) setAddShown(true)
  if (partyId && addShown) setAddShown(false)
  const viewId = partyId ?? shownId
  const { user } = useAuth()
  const sheetLayout = useSheetLayout(LAYOUT_STORAGE_KEY)
  const fullPage = sheetLayout.fullPage
  const party = useQuery({
    queryKey: keys.party(viewId ?? ""),
    queryFn: () => fetchParty(viewId ?? ""),
    enabled: open && Boolean(viewId),
  })
  const shown: Party | undefined =
    party.data ?? (row && row.id === viewId ? row : undefined)
  const canEdit = can(user, "party_write")
  if (addMode || (addShown && !open))
    return (
      <FormSheet
        {...add.sheet}
        open={addMode}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        onCloseComplete={() => {
          setAddShown(false)
          add.reset()
        }}
        size="profile"
        contentSizing="fill"
        mobileDrawerSize="tall"
        mobileClosePlacement="header"
        footerDensity="band"
      >
        {add.body}
      </FormSheet>
    )
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={shown?.display_name ?? "Supplier"}
      headerLayout="record"
      titleLeading={
        shown ? (
          <PartyProfileButton party={shown} canEdit={canEdit} />
        ) : undefined
      }
      description={shown && !shown.is_active ? "Archived" : undefined}
      headerRow={shown ? <SupplierActionChips party={shown} /> : undefined}
      size={fullPage ? "full" : "profile"}
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={
        shown ? (
          <PartySheetHeaderActions
            kind="supplier"
            party={shown}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null
      }
      footer={null}
    >
      {viewId ? (
        <QueryGate
          isPending={!shown && party.isPending}
          error={shown ? null : party.error}
          onRetry={() => void party.refetch()}
          isRetrying={party.isFetching}
          recovery="This supplier could not be loaded. Check the connection and try again."
        >
          {shown ? (
            <div className="flex min-w-0 flex-col gap-4">
              {/* A failed refresh keeps the last known details, and says so. */}
              {party.isError ? (
                <ErrorAlert
                  error={party.error}
                  title="Supplier details may be out of date"
                  onRetry={() => void party.refetch()}
                  isRetrying={party.isFetching}
                  recovery="This supplier could not be refreshed. Check the connection and try again."
                />
              ) : null}
              <SheetBody key={shown.id} party={shown} fullPage={fullPage} />
            </div>
          ) : null}
        </QueryGate>
      ) : null}
    </FormSheet>
  )
}

function SheetBody({ party, fullPage }: { party: Party; fullPage: boolean }) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const canEdit = can(user, "party_write")
  const [section, setSection] = useState<SupplierSection>("details")
  // Details sit in the left column on the full page, so its tabs start at
  // Activity.
  const shownSection: SupplierSection =
    fullPage && section === "details" ? "activity" : section

  const details = (
    <SupplierDetails party={party} books={books} canEdit={canEdit} />
  )

  const tabs = (
    <Tabs
      value={shownSection}
      onValueChange={(value) => setSection(value as SupplierSection)}
      className="min-w-0"
    >
      <TabsList variant="bar" aria-label="Supplier sections">
        {fullPage ? null : (
          <TabsTrigger value="details">
            <HugeiconsIcon icon={UserCircleIcon} aria-hidden="true" />
            Details
          </TabsTrigger>
        )}
        <TabsTrigger value="activity">
          <HugeiconsIcon icon={Activity01Icon} aria-hidden="true" />
          Activity
        </TabsTrigger>
        <TabsTrigger value="account">
          <HugeiconsIcon icon={Book02Icon} aria-hidden="true" />
          Account
        </TabsTrigger>
      </TabsList>
      {fullPage ? null : (
        <TabsContent value="details" className="mt-2">
          {details}
        </TabsContent>
      )}
      <TabsContent value="activity" className="mt-2">
        <PartyActivity partyId={party.id} headingLevel={3} />
      </TabsContent>
      <TabsContent value="account" className="mt-2">
        {books ? (
          <PartyAccount party={party} />
        ) : (
          <Alert>
            <AlertTitle>Account activity</AlertTitle>
            <AlertDescription>
              Account documents are for the owner and accountant.
            </AlertDescription>
          </Alert>
        )}
      </TabsContent>
    </Tabs>
  )

  return fullPage ? (
    <RecordProfileColumns details={details}>{tabs}</RecordProfileColumns>
  ) : (
    tabs
  )
}

/**
 * Who the supplier is and how to reach them, each detail edited in place as
 * on the customer sheet. A company adds its legal name, location and the
 * contact person staff order from. The owner and accountant set the
 * supplier's own payment terms; blank uses the shop default.
 */
function SupplierDetails({
  party,
  books,
  canEdit,
}: {
  party: Party
  books: boolean
  canEdit: boolean
}) {
  const saveField = usePartyFieldSave(party)
  const company = partyEntityType(party) === "company"
  const [adding, setAdding] = useState<PartyExtraContactField | null>(null)
  // The + beside a main mobile or email, while there is room for one more.
  const addTo = (field: PartyExtraContactField) =>
    canEdit && !adding && (party[field]?.length ?? 0) < MAX_EXTRA_CONTACTS
      ? () => setAdding(field)
      : undefined
  const extras = (field: PartyExtraContactField) => (
    <ExtraContacts
      party={party}
      field={field}
      canEdit={canEdit}
      adding={adding === field}
      onAdd={addTo(field)}
      onAddDone={() => setAdding(null)}
    />
  )
  const map = party.map_url ? mapLinkLabel(party.map_url, party.address) : null
  const terms = party.effective_supplier_payment_terms_days
  const ownTerms = party.supplier_payment_terms_days
  const hasContactPerson = Boolean(
    party.contact_name ||
    party.contact_role ||
    party.contact_phone ||
    party.contact_email ||
    party.contact_extra_phones?.length ||
    party.contact_extra_emails?.length
  )

  const profileField = (
    field: keyof PartyCommercialProfile,
    props: {
      icon: IconSvgElement
      label: string
      addLabel: string
      editor?: InlineEditor
      display?: ReactNode
      actions?: ReactNode
    }
  ) => (
    <InlineField
      {...props}
      value={party[field] ?? ""}
      canEdit={canEdit}
      validate={(value) => profileProblem(party, field, value)}
      onSave={(value) => saveField({ field, value })}
    />
  )

  return (
    <RecordSections>
      <RecordSection title={company ? "Company" : "Contact"}>
        <InlineField
          icon={UserIcon}
          label="Name"
          value={party.display_name}
          addLabel="Add name"
          canEdit={canEdit}
          editor={{ kind: "text", maxLength: 200 }}
          validate={(value) => (value.trim() ? undefined : "Enter a name.")}
          onSave={(value) => saveField({ field: "display_name", value })}
        />
        <InlineField
          icon={company ? Building03Icon : UserIcon}
          label="Type"
          // Not yet classified reads as a person, as in the register.
          value={company ? "company" : "person"}
          display={company ? "Company" : "Person"}
          addLabel="Choose person or company"
          canEdit={canEdit}
          editor={{ kind: "select", options: ENTITY_OPTIONS }}
          onSave={(value) =>
            saveField({ field: "entity_type", value: value as PartyEntityType })
          }
        />
        {company || party.legal_name
          ? profileField("legal_name", {
              icon: Building03Icon,
              label: "Legal name",
              addLabel: "Add legal name",
              editor: { kind: "text", maxLength: 200 },
            })
          : null}
        <InlineField
          icon={SmartPhone01Icon}
          label="Mobile"
          value={party.phone ?? ""}
          display={<bdi>{formatPhone(party.phone ?? "")}</bdi>}
          addLabel="Add mobile"
          canEdit={canEdit}
          editor={{ kind: "phone" }}
          validate={phoneProblem}
          onSave={(value) => saveField({ field: "phone", value })}
          actions={
            party.phone ? (
              <PhoneActions phone={party.phone} onAdd={addTo("extra_phones")} />
            ) : null
          }
        />
        {extras("extra_phones")}
        <InlineField
          icon={Mail01Icon}
          label="Email"
          value={party.email ?? ""}
          addLabel="Add email"
          canEdit={canEdit}
          editor={{ kind: "text", type: "email", maxLength: 254 }}
          validate={emailProblem}
          onSave={(value) => saveField({ field: "email", value })}
          actions={
            party.email ? (
              <EmailActions email={party.email} onAdd={addTo("extra_emails")} />
            ) : null
          }
        />
        {extras("extra_emails")}
        {company || party.map_url
          ? profileField("map_url", {
              icon: Location01Icon,
              label: "Location",
              addLabel: "Paste a map link",
              editor: { kind: "text", type: "url", maxLength: 2000 },
              display: map ? <MapLinkText map={map} /> : undefined,
              actions:
                party.map_url && map ? (
                  <MapActions
                    mapUrl={party.map_url}
                    label={map.label}
                    provider={map.provider}
                  />
                ) : null,
            })
          : null}
        {company || party.address
          ? profileField("address", {
              icon: MapsLocation01Icon,
              label: "Address",
              addLabel: "Add address",
              editor: { kind: "multiline", maxLength: 2000 },
            })
          : null}
        <InlineField
          icon={InformationCircleIcon}
          label="About"
          value={party.notes}
          addLabel="Add a short description"
          canEdit={canEdit}
          editor={{ kind: "multiline", maxLength: 2000 }}
          onSave={(value) => saveField({ field: "notes", value })}
        />
        <InlineField
          icon={UserCircleIcon}
          label="Also"
          value={party.is_customer ? "customer" : "supplier"}
          display={
            party.is_customer ? (
              <Badge variant="outline">Also a customer</Badge>
            ) : (
              <NotAdded>Supplier only</NotAdded>
            )
          }
          addLabel="Supplier only"
          canEdit={canEdit}
          editor={{ kind: "select", options: ROLE_OPTIONS }}
          onSave={(value) =>
            saveField({ field: "is_customer", value: value === "customer" })
          }
        />
        {books ? (
          <InlineField
            icon={Calendar03Icon}
            label="Pay within"
            value={
              ownTerms === null || ownTerms === undefined
                ? ""
                : String(ownTerms)
            }
            display={
              ownTerms === null || ownTerms === undefined
                ? undefined
                : termsLabel(ownTerms)
            }
            addLabel={
              terms === null || terms === undefined
                ? "Add payment terms"
                : `${termsLabel(terms)} (shop default)`
            }
            canEdit={canEdit}
            editor={{ kind: "text", maxLength: 4 }}
            validate={(value) =>
              parseTermsDays(value) === undefined
                ? "Enter whole days from 0 to 3650, or leave it blank for the shop default."
                : undefined
            }
            onSave={(value) =>
              saveField({
                field: "supplier_payment_terms_days",
                value: parseTermsDays(value) ?? null,
              })
            }
          />
        ) : null}
        <RecordRow icon={Calendar03Icon} label="Added">
          {formatPostedOn(party.created_at)}
        </RecordRow>
      </RecordSection>
      {company || hasContactPerson ? (
        <RecordSection title="Contact person">
          {profileField("contact_name", {
            icon: UserIcon,
            label: "Name",
            addLabel: "Add contact name",
            editor: { kind: "text", maxLength: 200 },
          })}
          {profileField("contact_role", {
            icon: Briefcase01Icon,
            label: "Job title",
            addLabel: "Add job title",
            editor: { kind: "text", maxLength: 200 },
          })}
          {profileField("contact_phone", {
            icon: SmartPhone01Icon,
            label: "Mobile",
            addLabel: "Add contact mobile",
            editor: { kind: "phone" },
            display: <bdi>{formatPhone(party.contact_phone ?? "")}</bdi>,
            actions: party.contact_phone ? (
              <PhoneActions
                phone={party.contact_phone}
                onAdd={addTo("contact_extra_phones")}
              />
            ) : null,
          })}
          {extras("contact_extra_phones")}
          {profileField("contact_email", {
            icon: Mail01Icon,
            label: "Email",
            addLabel: "Add contact email",
            editor: { kind: "text", type: "email", maxLength: 254 },
            actions: party.contact_email ? (
              <EmailActions
                email={party.contact_email}
                onAdd={addTo("contact_extra_emails")}
              />
            ) : null,
          })}
          {extras("contact_extra_emails")}
        </RecordSection>
      ) : null}
    </RecordSections>
  )
}

/**
 * The header's second row: one-tap actions as chips, with + Action to choose
 * which show (kept in this browser). An action the supplier cannot take (no
 * mobile for Call, no email for Email) leaves its chip out.
 */
function SupplierActionChips({ party }: { party: Party }) {
  // Every saved mobile and email, the contact person's included (a company
  // may only have those). With more than one, the chip asks which.
  const mobiles = partyPhoneChoices(party).map((choice) => ({
    ...choice,
    value: formatPhone(choice.value),
  }))
  const chats = mobiles.filter((choice) => whatsAppHref(choice.value))
  const emails = partyEmailChoices(party)

  function chip(action: SupplierAction): ReactNode {
    switch (action) {
      case "call":
        return (
          <ContactChip
            choices={mobiles}
            icon={Call02Icon}
            label="Call"
            href={telHref}
          />
        )
      case "whatsapp":
        return (
          <ContactChip
            choices={chats}
            icon={WhatsappIcon}
            label="WhatsApp"
            href={(value) => whatsAppHref(value) ?? ""}
            external
          />
        )
      case "email":
        return <EmailChip choices={emails} />
    }
  }

  return (
    <RecordActionChips
      label="Supplier actions"
      actions={SUPPLIER_ACTIONS}
      defaults={DEFAULT_SUPPLIER_ACTIONS}
      storageKey={ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      chip={chip}
    />
  )
}
