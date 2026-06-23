/\*\*

- Module documentation
-
- ## Module Contract Rules
-
- - Every module implements `ModuleContract` with `registerRoutes()` and `getPublicAPI()`
- - Modules receive dependencies via constructor (never import global state)
- - Modules expose only a public API contract; internal code is private
- - Modules MUST NOT import repositories from other domain modules
- - Cross-module calls use the public API or emit events through the shared event bus
-
- ## Ownership
-
- | Module | Owns | Routes | Public API |
- | --- | --- | --- | --- |
- | `health` | N/A | `/health` | `checkHealth()` |
- | `authentication` | `users`, `sessions` | `/auth/*` | Login, session validation |
- | `user-management` | `tenants`, `memberships`, `org_units` | `/tenants/*`, `/users/*` | Tenant/membership/org APIs |
- | `access-control` | `permissions`, `roles`, `role_assignments` | `/roles/*`, `/permissions/*` | Authorization decisions |
- | `expense` | `expenses` | `/expenses/*` | Expense CRUD |
- | `payroll` | `payroll_runs`, `payroll_entries` | `/payroll/*` | Payroll operations |
- | `reporting` | `report_definitions`, `report_runs` | `/reports/*` | Report execution |
- | `workflow` | `workflow_instances`, `workflow_tasks` | `/workflows/*` | Workflow tasks |
- | `notification` | `notifications` | `/notifications/*` | Notification list |
- | `invoice` | `invoices` | `/invoices/*` | Invoice CRUD |
- | `audit` | `audit_events`, `outbox_events` | `/audit/*` | Audit search |
-
- ## Example: Creating a Module
-
- ```javascript

  ```
- // src/modules/mymodule/index.js
- import { ModuleContract } from '../../shared/modules.js';
-
- class MyModule extends ModuleContract {
- constructor(deps) {
-     super(deps);
-     this.logger = deps.logger;
-     // Inject other deps: db, eventBus, etc.
- }
-
- registerRoutes(router) {
-     router.get('/mymodule/data', (req, res) => {
-       res.json({ data: 'value' });
-     });
- }
-
- getPublicAPI() {
-     return {
-       getData: () => ({ data: 'value' }),
-     };
- }
- }
-
- export default MyModule;
- ```

  ```
-
- ## Repository Ownership
-
- Each module owns its database tables and repository layer. Never import:
- - `const { getExpenses } = require('../expense/repository.js');  // WRONG`
-
- Instead, use the public API:
- - `const expenses = this.expenseAPI.getExpenses(tenantId);  // RIGHT`
    \*/
