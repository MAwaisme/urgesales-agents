# API

Auth: `Authorization: Bearer <token>` from `/api/auth/login` or `/api/auth/signup`. Roles: owner > manager > staff > viewer.

| Method | Path | Role | Purpose |
|---|---|---|---|
| POST | /api/auth/signup | — | Company, NIF (validated), pack, owner user, `acceptDpa: true` |
| POST | /api/auth/login · /logout | — / viewer | Session |
| GET | /api/me | viewer | User, tenant, settings |
| PUT | /api/policy | owner | Approval preset, daily cap, max discount |
| GET/POST/DELETE | /api/knowledge | viewer / manager | Knowledge base (only `approved` items are used) |
| GET | /api/approvals | staff | Pending approvals (expired ones are closed, not sent) |
| POST | /api/approvals/:id/decide | staff | `{decision: approve\|reject, editedText?}` |
| GET | /api/handovers · POST /:id/close | staff | Human handovers |
| GET | /api/conversations · /:id · POST /:id/reply | staff | Inbox |
| GET | /api/audit | manager | Audit log |
| GET | /api/report/weekly | viewer | Weekly owner report |
| POST | /api/simulate/inbound | manager | Test the agent as a customer |
| GET | /api/appointments | staff | Health: bookings |
| GET | /api/buyers · POST /api/buyers/import | staff / manager | Export: buyers |
| POST | /api/export/score | manager | E1: score buyers against a brief |
| POST | /api/export/campaign | manager | E1: compliance check + drafts → approvals |
| POST | /api/export/reactivate | manager | E3: dormant past buyers → personal messages → approvals |
| POST | /api/export/reply | staff | Log & classify a buyer reply |
| POST | /api/export/check | viewer | Check one country/channel |
| PUT | /api/settings/counsel-verified | owner | Countries cleared by counsel |
| POST | /api/public/:tenant/chat | public | Website widget |
| POST | /api/public/:tenant/object | public | GDPR objection / access / erasure |
| GET | /api/platform/models · /countries | public | Model catalogue, country rules |
