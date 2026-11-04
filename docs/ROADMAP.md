# Roadmap (PRD v3 §18)

## Done in this MVP
- Engine: runtime, EU model router, approvals, guardrails, audit, knowledge, weekly report
- Health H1 (enquiry → booking) and H2 (reminder scheduling, reply parsing, waitlist logic)
- Export E3 (win back dormant buyers: rank, per-country rules, personal message in their language, approval) — moved into MVP after the v3 review
- Export E1 (score, country rules, drafts, approval, follow-up timing, reply classification) and E4 (inbound)
- PT-PT / EN dashboard, website widget, GDPR objection page, roles, Docker, CI

## Next (MVP completion, months 3–6)
- [ ] Real channel delivery: WhatsApp BSP adapter + template registration, SMTP / Gmail / Microsoft 365 sending with dedicated domains and warm-up
- [ ] Reminder worker (cron) that sends H2 reminders and processes YES / CHANGE replies
- [ ] Follow-up worker for E1 (day 4 / 9 / 16)
- [ ] Google / Outlook calendar sync for real availability
- [ ] HubSpot or Pipedrive sync
- [ ] Claude adapter (Vertex / Bedrock EU)
- [ ] Billing: IVA invoices via certified software (Moloni / InvoiceXpress), SEPA Direct Debit, MB WAY
- [ ] LinkedIn assisted queue (agent drafts, human sends)
- [ ] PT-PT evaluation set and weekly evals
- [ ] Rate limiting on public endpoints, 2FA, pen test

## Launch phase (months 6–12)
- E2 trade fairs, H3 recalls, H4 international patients
- Moloni or PHC connector, first clinic-software connector, Doctoralia co-existence
- Voice for clinics, FR / DE / ES for Health

## Year 2–3
- Real Estate, Hospitality, Construction, Retail & Services, Energy packs; self-serve onboarding; Spain pilot
