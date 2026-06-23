# Remaining Open Questions

The original project-owner questions have been answered and incorporated. The items below are non-blocking implementation details; proposed defaults allow work to begin without another decision round.

| Question | Proposed default |
| --- | --- |
| Which SQLite query/migration library? | Choose a mature JavaScript library after a quick dependency/runtime check; keep repositories library-specific and domain contracts library-neutral. |
| Cookie session or bearer access token plus session record? | Secure HTTP-only cookie containing a signed short-lived session reference; add CSRF protection to mutations. |
| Password hasher? | Argon2id if installation is reliable on the target environment; bcrypt otherwise. |
| Test runner? | Use the runner best supported by the selected project setup, with API integration tests against an isolated SQLite database. |
| UI component library? | Prefer lightweight CSS/components already available; do not let UI dependencies dominate schedule. |
| Report set? | Tenant member summary, expense summary by status/org unit, invoice summary by status, and payroll-run summary with sensitive fields permission-gated. |
| Workflow shape? | Single approval task per submitted Expense/Invoice; domain action is re-authorized when completing the task. |
| Notification content? | Generic action/status text plus safe resource type/reference; protected details require opening the authorized domain route. |
| Session lifetime? | Short demo-friendly access/session window with explicit logout and administrative revocation; exact duration configurable. |
| Time-bounded role fields? | Keep `valid_from`/`valid_until` in the model and evaluator if low-cost; no dedicated administration UX. |

## Questions to revisit only if constraints change

- Must the evaluator run the project on a Node version that prevents a chosen SQLite/password native module?
- Must the final submission include a generated PDF in addition to Markdown?
- Is there a fixed presentation/demo duration that should alter how many UI flows are foregrounded?
- Are accessibility, browser support, or visual-brand requirements being graded explicitly?

Until new constraints are supplied, the proposed defaults are considered accepted working assumptions.
