---
created: 2026-12-10 18:06 +0530
updated: 2026-12-10 18:09 +0530
area: followup-call-query
status: implemented
---

# Speed up follow-up calls

| id | task | status | created | started | implemented | undone | files |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lead-index | Index lead id lookups and update follow-ups by primary key | implemented | 2026-12-10 18:06 +0530 | 2026-12-10 18:06 +0530 | 2026-12-10 18:09 +0530 | | server/services/leadsService.js, server/index.js |
| call-index | Index live-call lookups and skip repeat lead scans | implemented | 2026-12-10 18:06 +0530 | 2026-12-10 18:06 +0530 | 2026-12-10 18:09 +0530 | | server/services/kommunoService.js |
| followup-lookup | Look up the parent lead once while filtering follow-ups | implemented | 2026-12-10 18:06 +0530 | 2026-12-10 18:06 +0530 | 2026-12-10 18:09 +0530 | | components/FollowUps.tsx |
