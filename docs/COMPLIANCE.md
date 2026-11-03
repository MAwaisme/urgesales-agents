# Compliance implementation

> Planning summary, not legal advice. Items marked **COUNSEL** must be confirmed by a Portuguese lawyer.

## GDPR
- Signup requires DPA acceptance; tenant = controller, UrgeSales = processor.
- Art. 14 source notice in the first message to any contact not collected directly (6 languages).
- Public objection / access / erasure page: `/object.html?t=<tenant>` → suppression list (permanent), DSAR handover, or erasure.
- PII masked in audit previews.
- **COUNSEL:** DPIA (Health Pack, outbound prospecting), DPO appointment, retention periods, sub-processor list.

## EU AI Act Art. 50
- AI disclosure at the start of every conversation (`aiDisclosure`), and in the website widget header.
- No high-risk uses: no triage, credit, hiring or insurance decisions.

## Health
- Admin only. Emergency patterns (PT/EN/FR/DE/ES) → fixed "call 112 or the clinic" message, urgent handover, no model call.
- Clinical questions → fixed redirect + handover, no model call.
- Model replies are grounded in approved knowledge only; anything resembling medical advice is blocked before sending.
- Booking collects 4 fields only; widget says "don't send health details here".
- **COUNSEL:** ERS registration check at onboarding, medical / dental order advertising rules, medical-device scope.

## Outbound (Export Pack)
- Country rule table in `packages/engine/src/compliance/outbound.ts`.
- DE, ES, IT: no cold email; agent proposes LinkedIn (assisted), phone, partner introduction.
- PT, FR, GB, NL, US: cold email only to allowed recipient types **and only after the owner marks the country as counsel-verified** in Settings.
- Prior relationship (fair contact, customer, inbound) allows email everywhere.
- Every outreach needs owner approval; daily send caps; global suppression list; no re-contact after objection.
- **COUNSEL:** every country before campaigns run there; Gulf rules.

## WhatsApp
- Each agent is the assistant of one named business (Meta policy).
- Business-initiated messages use templates (`appt_confirm_48h_pt_pt`, …) and require opt-in.
