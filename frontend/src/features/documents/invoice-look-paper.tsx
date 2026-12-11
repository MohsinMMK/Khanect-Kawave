import type { DocumentAppearance } from "@/features/sales-documents/document-look"
import type { PaperPresentation } from "@/features/sales-documents/document-branding"
import { LookPaper } from "@/features/sales-documents/look-paper"
import type { DocumentView } from "@/lib/types"
import { invoiceLookModel } from "./invoice-look-model"

export function InvoiceLookPaper({
  document,
  appearance,
  partyName,
  shopName,
  presentation,
  headingLevel,
}: {
  document: DocumentView
  appearance: DocumentAppearance
  partyName?: string
  shopName?: string
  presentation: PaperPresentation | null
  headingLevel?: 1 | 2 | 3
}) {
  return (
    <LookPaper
      model={invoiceLookModel({ document, partyName, shopName, presentation })}
      appearance={appearance}
      headingLevel={headingLevel}
    />
  )
}
