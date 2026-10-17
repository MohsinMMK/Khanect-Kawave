import { createFileRoute } from "@tanstack/react-router"

import { TERMS_OF_SERVICE } from "@/features/legal/legal-content"
import { LegalPage } from "@/features/legal/legal-page"

/** Kawave's terms of service, public to everyone and linked from Google sign-in. */
export const Route = createFileRoute("/terms")({
  component: TermsPage,
})

function TermsPage() {
  return <LegalPage content={TERMS_OF_SERVICE} />
}
