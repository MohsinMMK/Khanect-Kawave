# First-run & Settings audit: Khanect Kawave

## 1. Current journey

- `/signup` (`frontend/src/routes/signup.tsx:9-22`): `AuthLayout` + `SignupForm`. Tabs Start a business / Join a team (`frontend/src/features/auth/signup-form.tsx:29-33`).
- Signup owner tab: fields Full name, Email, Business name (`signup-form.tsx:156-179`); submit Request business setup (`:213-215`); success Check your email + Request another setup email (`:114-150`); closed registration shows Alert (`:44-52`).
- Signup staff tab: informational Alert only, no inputs (`signup-form.tsx:54-62`).
- `/setup` (`frontend/src/routes/setup.tsx:4-13`): `AuthLayout` + `CredentialForm purpose="setup"`. Context Alert with business name + masked email (`frontend/src/features/auth/credential-form.tsx:184-198`); single New password field (`:231-264`); submit Confirm business setup (`:266-274`); done Business account ready + Sign in (`:138-156`); bad link Link unavailable Alert (`:158-167`).
- `/invite` (`frontend/src/routes/invite.tsx:4-13`): same shell. New member: Full name + New password (`credential-form.tsx:205-230`, `:231-264`); existing account (`password_ready`): Current password only (`:81`, `:232-233`).
- `/onboarding` (`frontend/src/routes/onboarding.tsx:26-56`): owner-only guard (`:12-22`), `BusinessProfileSection onboarding`. Managed orgs get full form; others get Existing installation Alert (`:46-54`). Form (`frontend/src/features/settings/business-profile.tsx:253-407`): Business name required (`:129`, `:286-289`), optional address/phone/email, Default document style + Default paper `NativeSelect`s (`:347-393`), Save and complete business setup (`:395-406`).
- Settings (`frontend/src/routes/_app/settings.tsx:8-19`; `frontend/src/features/settings/settings-workspace.tsx:63-78`): centered `DialogContent variant="workspace"` (`:248-256`) with 10 sections (shop, locations, warranty, documents, team, system, appearance, devices, capabilities, readiness). Phones use `AppSelect` section picker (`:283-303`); desktop uses section rail (`:304-341`). Managed shops render `BusinessProfileSection` with Invoices & quotes link (`:360-369`); others render `ShopSection`. Post-setup help lives in `GettingStartedGuide` `FormSheet` with 6 `Collapsible` stages (`frontend/src/components/getting-started-guide.tsx:190-248`).
- Shell: `AuthLayout` (`frontend/src/components/auth-layout.tsx:24-84`) hides each page description inside an `AccountHelp` tooltip beside the title (`:72-79`).

## 2. Eight highest-impact friction points

1. Page purpose hidden in tooltip. `auth-layout.tsx:72-79` puts `description` only in `AccountHelp`. Violates DESIGN account-entry visibility. Fix: render description as visible `text-sm text-muted-foreground` paragraph under the `h1`; keep `field-help` Button for extras.
2. Staff tab is a dead end. `signup-form.tsx:54-62` offers only an Alert, no next action for a user without their email open. Fix: use the documented Alert inline-action layout with a `Button` link to `/login`.
3. No sense of multi-step progress. Signup, email hop, setup, onboarding are four isolated `AuthLayout` titles. Fix: add `Progress` (`components/ui/progress.tsx`, verified present) plus DESIGN guided-task Back-and-step header.
4. Broken/expired links strand users. `credential-form.tsx:158-179` has unavailable/error states but no resend path, unlike signup's resend (`signup-form.tsx:130-149`). Fix: mirror that outline resend `Button` plus `ErrorAlert` retry inside the Alert flow.
5. Onboarding asks six things on one screen. Contacts, template, and paper share one `FieldGroup` (`business-profile.tsx:253-394`). Fix: keep only Business name here; move the rest to a post-setup checklist using existing `FieldGroup density="form-compact"` and `RecordPanel`.
6. Print defaults decided blind. `NativeSelect` template/paper (`business-profile.tsx:347-393`) have no preview; Settings already defers them behind an Invoices & quotes link (`:333-345`). Fix: reuse that link-button pattern on onboarding and defer to Settings documents.
7. Settings shows all 10 sections at once (`settings-workspace.tsx:63-78`); only readiness is gated (`:168-170`). Fix: first-run default to Shop, order the rest by the existing `GettingStartedGuide` stages; defer appearance/devices/system/capabilities.
8. Save/conflict feedback is quiet and technical. Success is a plain `role="status"` paragraph (`business-profile.tsx:223-227`); 409/ambiguous paths use Load-latest/Retry wording (`:182-189`, `:228-252`). Fix: use `Alert` success/warning variants, `ComparisonRows` (`settings-chrome.tsx:52-85`), and the shared Sonner confirmation pattern.

## 3. One-decision-per-screen sequence (max 6)

1. Account: name, email, business name, then Check-email terminal.
2. Password: one password-only screen from the email link.
3. Shop name: single required field; Save and continue.
4. Receipt look: Simple/Detailed + paper, with live preview.
5. People: invite or skip; existing members confirm password.
6. Ready: terminal confirmation pointing to the post-setup checklist.

Deferred to Getting started checklist (`getting-started-guide.tsx:13-156`): address/phone/email, locations, accounting period/opening balances, catalog + purchases, payment/till setup, logo/payment details/return policy, warranties/capabilities.
