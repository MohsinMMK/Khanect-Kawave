import { createFileRoute } from "@tanstack/react-router"

import { PRIVACY_POLICY } from "@/features/legal/legal-content"
import { LegalPage } from "@/features/legal/legal-page"

/** Kawave's privacy policy, public to everyone and linked from Google sign-in. */
export const Route = createFileRoute("/privacy")({
  component: PrivacyPage,
})

function PrivacyPage() {
  return <LegalPage content={PRIVACY_POLICY} />
}
