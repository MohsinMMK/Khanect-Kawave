---
version: 1
slug: "frontend-src-features-auth-signup-form-tsx"
primary_target: "frontend/src/features/auth/signup-form.tsx"
related_targets: ["frontend/src/routes/signup.tsx","frontend/src/routes/login.tsx","frontend/src/routes/onboarding.tsx"]
---

# Account entry

Mode: Operate. Scope: signup design preview, existing real sign-in and authenticated onboarding entry.

## Direction contract

THESIS: Separate account entry from business setup; distinguish business owner from invited staff without exposing a role picker.

OWN-WORLD: Existing cyan/neutral Luma primitives, DM Sans and Montserrat. Flat muted context panel, unboxed form, logical spacing and visible focus. No fabricated dashboard, logos or testimonials.

STORY: Visitor chooses owner or invited staff, previews account details, then uses existing account sign-in. Owner sign-in leads to a clearly labeled onboarding preview; staff goes to existing workspace.

FIRST VIEWPORT: Desktop left two-fifths brand statement and Sales/Stock/Accounts line; right narrow top-aligned form with compact navigation and one action below fields. Phone keeps only brand/navigation and form. Explanations move to question-mark help; labels, errors and preview disclosure stay visible.

FORM: Workspace beside your account, candidate 3, seed 8d157dcc; user-selected split retained. Refinement request pins heading and tabs higher in document flow; varying panel height grows downward. Shared shadcn InputGroup encloses password-eye action. Help supports hover/focus/tap/Escape, with screen-reader hints kept intact. Native transitions only; no field entrance or height animation.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## References

Refinement reference, visually inspected: https://dribbble.com/shots/23795631-Authentication-Page-Minimalistic-and-Clean-UI-Design
Narrow form, quiet split hierarchy and restrained copy inform refinement. No copied imagery, placeholders-only labels, social authentication or purchase claims.

Dribbble split-screen UI: https://dribbble.com/search/split-screen-ui
Pinterest signup vs onboarding: https://in.pinterest.com/pin/building-an-effective-onboarding-experience-starts-from-understanding-that-signup-does-not-equal-onboarding-onboarding-is--134122895143285670/
References inform composition and account/setup separation only; no copied assets or factual claims.
