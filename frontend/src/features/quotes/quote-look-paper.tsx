import type { DocumentAppearance } from "@/features/sales-documents/document-look"
import type { PaperPresentation } from "@/features/sales-documents/document-branding"
import { LookPaper } from "@/features/sales-documents/look-paper"
import { quoteLookModel, type QuotePaperSource } from "./quote-look-model"

export function QuoteLookPaper({
  quote,
  appearance,
  presentation,
  headingLevel = 2,
}: {
  quote: QuotePaperSource
  appearance: DocumentAppearance
  presentation: PaperPresentation | null
  headingLevel?: 1 | 2 | 3
}) {
  return (
    <LookPaper
      model={quoteLookModel(quote, presentation)}
      appearance={appearance}
      headingLevel={headingLevel}
    />
  )
}
