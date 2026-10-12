import type { QuoteRevision } from "@/lib/quote-approval"
import { qatarWallToUtc, utcToQatarWall } from "@/lib/qatar"
import type { DocumentIdentity, RenderDocument } from "@/lib/render-document"
import type {
  DocumentView,
  RenderIssuerPresentation,
  ShopSettings,
} from "@/lib/types"
import { defaultQuoteValidUntil } from "@/features/quotes/quote-issue-defaults"

import {
  exampleDocumentNumber,
  numberPrefixError,
  quoteValidityError,
  type DocumentSettingsDraft,
} from "./document-settings-model"

/**
 * Example invoices and quotations for the Settings previews. They are built
 * in the browser from the shop's settings (including unsaved edits) and are
 * never sent anywhere: the papers that render them are the same components
 * the app prints with, so the preview shows how new documents will look.
 */

/** Everything an example document takes from the shop's settings. */
export type SampleDocumentSource = {
  shopName: string
  address: string
  phone: string
  email: string
  logo: ShopSettings["logo"]
  taxApplied: boolean
  taxStatus: string
  businessProfile: ShopSettings["business_profile"]
  paymentDetails: string
  footerText: string
  returnPolicy: string
  receiptShowsReferenceNotes: boolean
  invoicePrefix: string
  quotePrefix: string
  quoteValidityDays: number | null
  invoiceNotes: string
  quoteTerms: string
}

/** Unsaved Shop profile values that replace the saved ones in the example. */
export type SampleProfileOverrides = {
  shop_name?: string
  business_address?: string
  business_phone?: string
  business_email?: string
}

/**
 * The example's source: saved settings, then unsaved document settings and
 * unsaved profile values on top. Invalid unsaved values fall back to what a
 * new document would actually get (the standard prefix, the 7-day validity).
 */
export function sampleDocumentSource(
  settings: ShopSettings,
  edits: {
    documents?: DocumentSettingsDraft
    profile?: SampleProfileOverrides
  } = {}
): SampleDocumentSource {
  const documents = edits.documents
  const profile = edits.profile ?? {}
  const prefix = (value: string | undefined, saved: string | null) => {
    if (value === undefined) return saved ?? ""
    return numberPrefixError(value) ? "" : value.trim().toUpperCase()
  }
  const days = documents?.quote_validity_days.trim()
  const validity =
    documents === undefined
      ? (settings.quote_validity_days ?? null)
      : days && !quoteValidityError(days)
        ? Number(days)
        : null
  return {
    shopName: (profile.shop_name ?? settings.shop_name).trim(),
    address: (profile.business_address ?? settings.business_address ?? "")
      .trim()
      .replace(/\r\n/g, "\n"),
    phone: (profile.business_phone ?? settings.business_phone ?? "").trim(),
    email: (profile.business_email ?? settings.business_email ?? "").trim(),
    logo: settings.logo ?? null,
    taxApplied: settings.tax_applied,
    taxStatus: settings.tax_status,
    businessProfile: settings.business_profile,
    paymentDetails: (
      documents?.payment_details_text ??
      settings.payment_details_text ??
      ""
    ).trim(),
    footerText: (
      documents?.receipt_footer_text ??
      settings.receipt_footer_text ??
      ""
    ).trim(),
    returnPolicy: (
      documents?.return_policy_text ??
      settings.return_policy_text ??
      ""
    ).trim(),
    receiptShowsReferenceNotes:
      documents?.receipt_shows_reference_notes ??
      settings.receipt_shows_reference_notes ??
      false,
    invoicePrefix: prefix(
      documents?.invoice_number_prefix,
      settings.invoice_number_prefix ?? null
    ),
    quotePrefix: prefix(
      documents?.quote_number_prefix,
      settings.quote_number_prefix ?? null
    ),
    quoteValidityDays: validity,
    invoiceNotes: (
      documents?.invoice_default_notes ??
      settings.invoice_default_notes ??
      ""
    ).trim(),
    quoteTerms: (
      documents?.quote_default_terms ??
      settings.quote_default_terms ??
      ""
    ).trim(),
  }
}

type SampleLine = {
  name: string
  variant: string | null
  sku: string
  kind: string
  quantity: string
  unitPrice: string
  amount: string
  unit: string
  imei?: string
}

/** Realistic Qatar shop lines in QAR; amounts are quantity × unit price. */
const SAMPLE_LINES: Record<
  ShopSettings["business_profile"],
  { lines: SampleLine[]; total: string }
> = {
  electronics: {
    lines: [
      {
        name: "Samsung Galaxy A55",
        variant: "128 GB · Navy",
        sku: "SM-A556",
        kind: "device",
        quantity: "1",
        unitPrice: "1299.00",
        amount: "1299.00",
        unit: "pc",
        imei: "356938035643809",
      },
      {
        name: "USB-C fast charger",
        variant: "25 W",
        sku: "CHG-25W",
        kind: "accessory",
        quantity: "2",
        unitPrice: "59.00",
        amount: "118.00",
        unit: "pc",
      },
      {
        name: "Tempered glass screen protector",
        variant: null,
        sku: "SP-A55",
        kind: "accessory",
        quantity: "1",
        unitPrice: "35.00",
        amount: "35.00",
        unit: "pc",
      },
    ],
    total: "1452.00",
  },
  general_retail: {
    lines: [
      {
        name: "Arabic coffee",
        variant: "Cardamom · 500 g",
        sku: "COF-500",
        kind: "accessory",
        quantity: "4",
        unitPrice: "38.50",
        amount: "154.00",
        unit: "pack",
      },
      {
        name: "Dates gift box",
        variant: "Khalas · 1 kg",
        sku: "DAT-1KG",
        kind: "accessory",
        quantity: "2",
        unitPrice: "95.00",
        amount: "190.00",
        unit: "box",
      },
      {
        name: "Serving tray",
        variant: null,
        sku: "TRY-01",
        kind: "accessory",
        quantity: "1",
        unitPrice: "120.00",
        amount: "120.00",
        unit: "pc",
      },
    ],
    total: "464.00",
  },
}

const SAMPLE_CUSTOMER: DocumentIdentity = {
  entity_type: "company",
  legal_name: "Al Noor Trading W.L.L.",
  contact_name: "Fatima Al-Sulaiti",
  name: "Al Noor Trading",
  address: "Building 12, Street 230\nAl Sadd, Doha",
  phone: "+974 5512 3456",
  email: "accounts@alnoor.example",
}

const SAMPLE_REFERENCE = "PO-2231"

function optional(value: string): string | null {
  return value ? value : null
}

/** The presentation a new document would freeze from these settings. */
function issuerPresentation(
  source: SampleDocumentSource,
  kind: "invoice" | "quote"
): RenderIssuerPresentation | null {
  const presentation: RenderIssuerPresentation = {}
  if (source.logo)
    presentation.logo = {
      asset_id: source.logo.asset_id,
      sha256: source.logo.sha256,
      mime: source.logo.mime,
      ...(source.logo.width ? { width: source.logo.width } : {}),
      ...(source.logo.height ? { height: source.logo.height } : {}),
    }
  if (source.paymentDetails)
    presentation.payment_details = source.paymentDetails
  if (source.footerText) presentation.footer_text = source.footerText
  if (source.returnPolicy) presentation.return_policy = source.returnPolicy
  if (kind === "invoice" && source.receiptShowsReferenceNotes)
    presentation.receipt_shows_reference_notes = true
  return Object.keys(presentation).length ? presentation : null
}

function sampleRenderDocument(
  source: SampleDocumentSource,
  kind: "invoice" | "quote",
  now: number
): RenderDocument {
  const { lines, total } = SAMPLE_LINES[source.businessProfile]
  const issuedAt = new Date(now).toISOString()
  const presentation = issuerPresentation(source, kind)
  return {
    contract_version: 1,
    document_id: `settings-example-${kind}`,
    document_type: kind === "invoice" ? "sale" : "quote",
    document_number: exampleDocumentNumber(
      kind,
      kind === "invoice" ? source.invoicePrefix : source.quotePrefix
    ),
    snapshot_version: 1,
    identity_provenance: "recorded_at_issue",
    issuer: {
      name: source.shopName || null,
      address: optional(source.address),
      phone: optional(source.phone),
      email: optional(source.email),
    },
    party_id: "settings-example-customer",
    customer: SAMPLE_CUSTOMER,
    currency: "QAR",
    issued_at: issuedAt,
    tax_status: source.taxStatus,
    tax_applied: source.taxApplied,
    lines: lines.map((line, index) => ({
      line_no: index + 1,
      line_kind: line.kind,
      quantity: line.quantity,
      unit_price: line.unitPrice,
      gross_amount: line.amount,
      net_amount: line.amount,
      identity: {
        recorded_at_posting: true,
        brand: null,
        product_name: line.name,
        variant_name: line.variant,
        sku: line.sku,
        service_name: null,
        base_unit_name: null,
        base_unit_symbol: line.unit,
        pack_name: null,
        pack_symbol: null,
        transaction_quantity: null,
        transaction_unit_price: null,
        imeis: line.imei ? [line.imei] : [],
        serial: null,
      },
    })),
    amounts: { subtotal: total, discount: "0.00", tax: "0.00", total },
    original_on_account: "0.00",
    terms: { payment_terms_days: null, due_on: null, provenance: "recorded" },
    accepted_offer: null,
    presentation:
      kind === "invoice"
        ? {
            customer_reference: SAMPLE_REFERENCE,
            customer_notes: optional(source.invoiceNotes),
          }
        : null,
    ...(presentation ? { issuer_presentation: presentation } : {}),
    transaction_date: utcToQatarWall(new Date(now)).slice(0, 10),
    transaction_date_source: "server_today",
    references: { originating_document_id: null, linked_document_id: null },
  }
}

/** An example sales invoice paid by card, as `CustomerInvoice` renders it. */
export function sampleInvoice(
  source: SampleDocumentSource,
  now: number = Date.now()
): DocumentView {
  const snapshot = sampleRenderDocument(source, "invoice", now)
  return {
    id: snapshot.document_id,
    doc_type: "sale",
    status: "posted",
    doc_number: snapshot.document_number,
    period_id: null,
    party_id: snapshot.party_id,
    originating_document_id: null,
    linked_document_id: null,
    currency: "QAR",
    memo: "",
    offset_amount: null,
    posted_at: snapshot.issued_at,
    journal_id: null,
    tax_status: snapshot.tax_status,
    tax_applied: snapshot.tax_applied,
    lines: [],
    journal_lines: [],
    settlements: [
      {
        id: "settings-example-payment",
        method: "card",
        amount: snapshot.amounts.total,
        terminal_reference: null,
        cash_session_id: null,
      },
    ],
    original_on_account: "0.00",
    render_document: snapshot,
  }
}

/** An example quotation revision, as `QuoteRevisionPaper` renders it. */
export function sampleQuote(
  source: SampleDocumentSource,
  now: number = Date.now()
): QuoteRevision {
  const snapshot = sampleRenderDocument(source, "quote", now)
  const { lines, total } = SAMPLE_LINES[source.businessProfile]
  return {
    render_document: snapshot,
    render_document_sha256: "",
    quote_id: "settings-example-quote",
    revision_id: "settings-example-revision",
    revision_number: 1,
    version: 1,
    snapshot_hash: "",
    expires_at: qatarWallToUtc(
      defaultQuoteValidUntil(source.quoteValidityDays, now)
    ),
    issued_at: snapshot.issued_at ?? new Date(now).toISOString(),
    state: "pending",
    non_reserving: true,
    snapshot: {
      party_id: snapshot.party_id,
      business: {
        display_name: source.shopName,
        legal_name: null,
        address: optional(source.address),
        phone: optional(source.phone),
        email: optional(source.email),
      },
      customer: {
        display_name: SAMPLE_CUSTOMER.name ?? "",
        contact_name: SAMPLE_CUSTOMER.contact_name,
        legal_name: SAMPLE_CUSTOMER.legal_name ?? null,
        address: SAMPLE_CUSTOMER.address,
        phone: SAMPLE_CUSTOMER.phone,
        email: SAMPLE_CUSTOMER.email,
      },
      quote_number: snapshot.document_number,
      currency: "QAR",
      tax_label: "Not a tax invoice",
      terms: optional(source.quoteTerms),
      payment_terms_days: null,
      customer_reference: SAMPLE_REFERENCE,
      lines: lines.map((line, index) => ({
        line_no: index + 1,
        description: line.variant
          ? `${line.name} · ${line.variant}`
          : line.name,
        sku: line.sku,
        quantity: line.quantity,
        unit_symbol: line.unit,
        unit_price: line.unitPrice,
        gross: line.amount,
        discount: "0.00",
        net: line.amount,
      })),
      gross: total,
      discount: "0.00",
      net: total,
      issuer_presentation: snapshot.issuer_presentation ?? null,
    },
  }
}
