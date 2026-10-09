**Read-only source audit.** No repository files changed. Findings describe source behavior; browser checks and tests were not run.

**1. Current journey**

| Screen | Fields and decisions |
|---|---|
| `/signup` | “Start a business” versus “Join a team.” Registration checks server availability, then requests full name, email and business name. Acceptance shows email instructions and a resend button; staff receive invitation instructions. [signup-form.tsx:29](frontend/src/features/auth/signup-form.tsx:29), [fields:157](frontend/src/features/auth/signup-form.tsx:157). |
| `/setup` | Email-link inspection, business/masked-email context, new password and confirmation. Success requires another sign-in. [setup.tsx:7](frontend/src/routes/setup.tsx:7), [credential-form.tsx:180](frontend/src/features/auth/credential-form.tsx:180). |
| `/invite` | Assigned business/role; new accounts enter full name/new password, existing accounts enter current password. Acceptance leads to sign-in. [credential-form.tsx:138](frontend/src/features/auth/credential-form.tsx:138), [fields:205](frontend/src/features/auth/credential-form.tsx:205). |
| Sign-in | Incomplete managed owners go to onboarding; others go Home. [login-form.tsx:37](frontend/src/features/auth/login-form.tsx:37). |
| `/onboarding` | Owner-only: business name, optional address/phone/email, receipt versus invoice, A4/A5/thermal paper, then Save and complete. An “Open workspace” link is already available. [onboarding.tsx:20](frontend/src/routes/onboarding.tsx:20), [business-profile.tsx:253](frontend/src/features/settings/business-profile.tsx:253). |

Settings uses a desktop rail and phone selector, rendering one section. Sections cover shop/contact details; locations; warranty duration/terms; document logo/defaults/payment/receipt/numbering/paper; team access; system information; appearance; scanner calibration; business capabilities; owner readiness. [settings-workspace.tsx:63](frontend/src/features/settings/settings-workspace.tsx:63), [section rendering:360](frontend/src/features/settings/settings-workspace.tsx:360).

**2. Eight highest-impact friction points, ranked**

1. **Section switching loses inline drafts.** Dismissal/navigation guards track Team only; profile and document drafts are local state. Extend the existing guard to both editors, using `AlertDialog` for discard and pending locks. [guards:194](frontend/src/features/settings/settings-workspace.tsx:194), [profile:102](frontend/src/features/settings/business-profile.tsx:102), [documents:96](frontend/src/features/settings/settings-documents.tsx:96).

2. **Managed password limits conflict.** Creation validates 15–256 characters; Team current-password entry caps at 200. Reuse the existing invitation current-password allowance in Team’s shared `AccountPasswordInput`. [validation:107](frontend/src/lib/account-lifecycle.ts:107), [Team:852](frontend/src/features/settings/settings-business-team.tsx:852), [invitation:240](frontend/src/features/auth/credential-form.tsx:240).

3. **Onboarding bundles unrelated decisions.** Contacts, document style and paper accompany business identity. Keep identity confirmation first; defer optional configuration using `Collapsible` and the guided-stage rules. [business-profile.tsx:253](frontend/src/features/settings/business-profile.tsx:253), [DESIGN.md:179](DESIGN.md:179).

4. **Completion leaves the editable form visible.** Saving adds a notice while retaining the form and completion button. Replace successful onboarding with an `Alert` receipt and one “Continue to workspace” `Button`, following terminal-success guidance. [business-profile.tsx:164](frontend/src/features/settings/business-profile.tsx:164), [button:395](frontend/src/features/settings/business-profile.tsx:395), [DESIGN.md:551](DESIGN.md:551).

5. **Server failure blocks device-local settings.** The outer settings `QueryGate` wraps navigation and Appearance. Keep navigation available; gate server-dependent sections individually with existing loading/error primitives. [settings-workspace.tsx:273](frontend/src/features/settings/settings-workspace.tsx:273).

6. **Unavailable links end without an action.** Setup/invitation failures only say “Ask for a new email link.” Add purpose-specific `Button` actions: setup-email request, invitation instructions, and sign-in for already-used links. [credential-form.tsx:158](frontend/src/features/auth/credential-form.tsx:158).

7. **Document Save follows five configuration groups.** Save, Discard and the unsaved count appear only below all groups. Use `Collapsible` disclosure and a persistent action row with existing `Button` primitives, retaining the single inline form. [settings-documents.tsx:318](frontend/src/features/settings/settings-documents.tsx:318), [actions:522](frontend/src/features/settings/settings-documents.tsx:522).

8. **Resend has no success acknowledgment.** The handler awaits resend but sets no receipt. Add a polite status/`Alert` confirming request acceptance, preserving conditional-delivery wording. [signup-form.tsx:133](frontend/src/features/auth/signup-form.tsx:133).

**3. Proposed sequence — one decision per screen**

1. Choose **start a business** or **join by invitation**.
2. Owners submit the existing registration fields.
3. Confirm email-linked identity and password; invited staff enter the existing new/existing-account fields.
4. Sign in, preserving current session contracts.
5. Owners review the saved business name and complete setup; invited staff enter Home directly.

Defer contacts, document defaults/branding, locations, warranty, capabilities, team invitations, appearance and hardware calibration to a role-aware post-setup checklist. Include accounting-period/opening-balance and catalog/stock preparation before trading, following the existing [Getting started guide:13](frontend/src/components/getting-started-guide.tsx:13). Show completion only from verified server facts.

