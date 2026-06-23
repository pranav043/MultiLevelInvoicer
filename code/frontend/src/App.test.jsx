import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from './App.jsx';

const alphaTenantId = 'tenant-alpha';
const betaTenantId = 'tenant-beta';

const authMePayload = {
  user: {
    id: 'user-1',
    email: 'admin@example.com',
    displayName: 'Admin User',
    status: 'active',
  },
  memberships: [
    {
      id: 'm-alpha-admin',
      tenant_id: alphaTenantId,
      tenant_name: 'Alpha Corp',
      status: 'active',
    },
    {
      id: 'm-beta-admin',
      tenant_id: betaTenantId,
      tenant_name: 'Beta Inc',
      status: 'active',
    },
  ],
  activeTenant: {
    tenantId: alphaTenantId,
    membershipId: 'm-alpha-admin',
  },
  csrfToken: 'csrf-from-me',
};

const createFakeDb = () => ({
  permissions: [
    { key: 'membership:manage' },
    { key: 'org_unit:manage' },
    { key: 'role:manage' },
    { key: 'assignment:manage' },
    { key: 'expense:create' },
    { key: 'invoice:create' },
    { key: 'workflow:act' },
    { key: 'payroll:create' },
    { key: 'payroll:update' },
    { key: 'payroll:finalize' },
    { key: 'reporting:run' },
    { key: 'reporting:run_sensitive' },
    { key: 'audit:read' },
  ],
  memberships: [
    { id: 'm-alpha-admin', display_name: 'Admin User', status: 'active', org_unit_id: 'ou-1' },
    {
      id: 'm-alpha-employee',
      display_name: 'Employee User',
      status: 'active',
      org_unit_id: 'ou-2',
    },
  ],
  orgUnits: [
    { id: 'ou-1', name: 'HQ', status: 'active' },
    { id: 'ou-2', name: 'Sales', status: 'active' },
  ],
  roles: [{ id: 'r-1', name: 'Tenant Administrator', status: 'active', is_system: 1 }],
  assignments: [
    {
      id: 'a-1',
      role_id: 'r-1',
      role_name: 'Tenant Administrator',
      scope_type: 'tenant',
      scope_org_unit_id: null,
      status: 'active',
    },
  ],
  expenses: [
    {
      id: 'exp-1',
      status: 'draft',
      amount_minor: 10000,
      currency: 'USD',
    },
  ],
  invoices: [
    {
      id: 'inv-1',
      vendor_name: 'Vendor One',
      status: 'draft',
      amount_minor: 20000,
      currency: 'USD',
    },
  ],
  tasks: [
    {
      id: 'task-1',
      resource_type: 'expense',
      resource_id: 'exp-1',
      status: 'pending',
    },
  ],
  notifications: [
    {
      id: 'note-1',
      title: 'Review needed',
      resource_type: 'invoice',
      resource_id: 'inv-1',
      read_at: null,
    },
  ],
  myPayroll: [
    {
      entry: { id: 'entry-1', gross_minor: 100000, deductions_minor: 20000, net_minor: 80000 },
      payrollRun: { id: 'run-1' },
    },
  ],
  payrollRuns: [
    {
      id: 'run-1',
      status: 'draft',
      period_start: '2026-06-01',
      period_end: '2026-06-15',
    },
  ],
  payrollEntries: [
    {
      entry: {
        id: 'entry-1',
        membership_id: 'm-alpha-employee',
        gross_minor: 100000,
        deductions_minor: 20000,
        net_minor: 80000,
      },
    },
  ],
  reportDefinitions: [
    {
      key: 'expense_summary',
      name: 'Expense Summary',
      sensitivity: 'normal',
    },
  ],
  reportRuns: [
    {
      id: 'rr-1',
      report_key: 'expense_summary',
      report_sensitivity: 'normal',
      status: 'completed',
    },
  ],
  auditEvents: [
    {
      id: 'audit-1',
      actor_type: 'user',
      actor_id: 'user-1',
      delegated_actor_id: null,
      calling_service: null,
      action: 'expense.create',
      target_type: 'expense',
      target_id: 'exp-1',
      outcome: 'success',
      reason_code: 'OK',
      correlation_id: 'corr-1',
      occurred_at: '2026-06-22T00:00:00.000Z',
    },
  ],
});

let fakeDb = createFakeDb();

const permissionAllow = new Set([
  'membership:read',
  'membership:manage',
  'org_unit:read',
  'org_unit:manage',
  'role:read',
  'role:manage',
  'assignment:read',
  'assignment:manage',
  'expense:read',
  'expense:create',
  'expense:submit',
  'expense:approve',
  'invoice:read',
  'invoice:create',
  'invoice:submit',
  'invoice:approve',
  'workflow:read',
  'workflow:act',
  'notification:read',
  'payroll:read',
  'payroll:create',
  'payroll:update',
  'payroll:finalize',
  'reporting:run',
  'reporting:run_sensitive',
  'audit:read',
]);

const ok = (data = {}) =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: new Headers({ 'x-correlation-id': 'corr-test' }),
    text: async () => JSON.stringify(data),
  });

const created = (data = {}) =>
  Promise.resolve({
    ok: true,
    status: 201,
    headers: new Headers({ 'x-correlation-id': 'corr-test' }),
    text: async () => JSON.stringify(data),
  });

const denied = (status, error, reason = 'FORBIDDEN') =>
  Promise.resolve({
    ok: false,
    status,
    headers: new Headers({ 'x-correlation-id': 'corr-denied' }),
    text: async () => JSON.stringify({ error, reason, status }),
  });

const routeMock = vi.fn(async (input, init = {}) => {
  const url = String(input);
  const method = (init.method || 'GET').toUpperCase();
  const path = url.replace('http://localhost:5001/api', '').replace(/^\/api/, '');

  if (path === '/auth/me' && method === 'GET') {
    return ok(authMePayload);
  }
  if (path === '/auth/login' && method === 'POST') {
    return ok({ csrfToken: 'csrf-login', user: authMePayload.user });
  }
  if (path === '/auth/logout' && method === 'POST') {
    return ok({ ok: true });
  }
  if (path === '/auth/active-tenant' && method === 'POST') {
    return ok({
      csrfToken: 'csrf-tenant',
      activeTenant: { tenantId: betaTenantId, membershipId: 'm-beta-admin' },
    });
  }

  if (path.endsWith('/authz/check') && method === 'POST') {
    const payload = JSON.parse(init.body || '{}');
    return ok({ allowed: permissionAllow.has(payload.permissionKey) });
  }

  if (path.endsWith('/memberships') && method === 'GET') {
    return ok({
      items: fakeDb.memberships,
      page: 1,
      pageSize: 20,
      total: fakeDb.memberships.length,
    });
  }
  if (path.endsWith('/memberships') && method === 'POST') {
    return created({ membership: { id: 'new-member' } });
  }
  if (path.includes('/memberships/') && path.endsWith('/status') && method === 'PATCH') {
    return ok({ membership: { id: 'm-alpha-employee', status: 'suspended' } });
  }

  if (path.endsWith('/org-units') && method === 'GET') {
    return ok({ items: fakeDb.orgUnits, page: 1, pageSize: 20, total: fakeDb.orgUnits.length });
  }
  if (path.endsWith('/org-units') && method === 'POST') {
    return created({ orgUnit: { id: 'new-ou' } });
  }
  if (path.includes('/org-units/') && path.endsWith('/archive') && method === 'PATCH') {
    return ok({ orgUnit: { id: 'ou-2', status: 'archived' } });
  }

  if (path.endsWith('/roles') && method === 'GET') {
    return ok({ items: fakeDb.roles, page: 1, pageSize: 20, total: fakeDb.roles.length });
  }
  if (path.endsWith('/roles') && method === 'POST') {
    return created({ role: { id: 'new-role' } });
  }
  if (path === '/permissions' && method === 'GET') {
    return ok({
      items: fakeDb.permissions,
      page: 1,
      pageSize: 20,
      total: fakeDb.permissions.length,
    });
  }

  if (path.endsWith('/assignments') && method === 'GET') {
    return ok({
      items: fakeDb.assignments,
      page: 1,
      pageSize: 20,
      total: fakeDb.assignments.length,
    });
  }
  if (path.endsWith('/assignments') && method === 'POST') {
    return created({ assignment: { id: 'new-assignment' } });
  }
  if (path.includes('/assignments/') && path.endsWith('/revoke') && method === 'POST') {
    return ok({ assignment: { id: 'a-1', status: 'revoked' } });
  }

  if (path.endsWith('/expenses') && method === 'GET') {
    return ok({ items: fakeDb.expenses, page: 1, pageSize: 20, total: fakeDb.expenses.length });
  }
  if (path.endsWith('/expenses') && method === 'POST') {
    fakeDb.expenses.unshift({
      id: 'exp-new',
      status: 'draft',
      amount_minor: 1000,
      currency: 'USD',
    });
    return created({ expense: { id: 'exp-new' } });
  }
  if (path.includes('/expenses/') && method === 'POST') {
    if (path.endsWith('/submit')) {
      fakeDb.expenses = fakeDb.expenses.map((item) =>
        item.id === 'exp-1' ? { ...item, status: 'submitted' } : item
      );
      return ok({ expense: { id: 'exp-1', status: 'submitted' } });
    }
    if (path.endsWith('/approve')) {
      return denied(403, 'Access denied');
    }
    return ok({ expense: { id: 'exp-1', status: 'submitted' } });
  }

  if (path.endsWith('/invoices') && method === 'GET') {
    return ok({ items: fakeDb.invoices, page: 1, pageSize: 20, total: fakeDb.invoices.length });
  }
  if (path.endsWith('/invoices') && method === 'POST') {
    return created({ invoice: { id: 'inv-new' } });
  }
  if (path.includes('/invoices/') && method === 'POST') {
    return ok({ invoice: { id: 'inv-1', status: 'submitted' } });
  }
  if (path.includes('/invoices/') && method === 'GET') {
    return denied(404, 'Resource not found', 'NOT_FOUND');
  }

  if (path.endsWith('/workflow-tasks') && method === 'GET') {
    return ok({ items: fakeDb.tasks, page: 1, pageSize: 20, total: fakeDb.tasks.length });
  }
  if (path.includes('/workflow-tasks/') && method === 'POST') {
    return ok({ task: { id: 'task-1', status: 'completed' } });
  }

  if (path.endsWith('/notifications') && method === 'GET') {
    return ok({
      items: fakeDb.notifications,
      page: 1,
      pageSize: 20,
      total: fakeDb.notifications.length,
    });
  }
  if (path.includes('/notifications/') && path.endsWith('/read') && method === 'PATCH') {
    return ok({ notification: { id: 'note-1', read_at: '2026-06-22T00:00:00.000Z' } });
  }

  if (path.endsWith('/my-payroll') && method === 'GET') {
    return ok({ items: fakeDb.myPayroll, page: 1, pageSize: 20, total: fakeDb.myPayroll.length });
  }
  if (path.endsWith('/payroll-runs') && method === 'GET') {
    return ok({
      items: fakeDb.payrollRuns,
      page: 1,
      pageSize: 20,
      total: fakeDb.payrollRuns.length,
    });
  }
  if (path.endsWith('/payroll-runs') && method === 'POST') {
    return created({ run: { id: 'run-2' } });
  }
  if (path.includes('/payroll-runs/') && path.endsWith('/entries') && method === 'GET') {
    return ok({
      items: fakeDb.payrollEntries,
      page: 1,
      pageSize: 20,
      total: fakeDb.payrollEntries.length,
    });
  }
  if (path.includes('/payroll-runs/') && path.endsWith('/entries') && method === 'POST') {
    return created({ entry: { id: 'entry-2' } });
  }
  if (path.includes('/payroll-runs/') && path.endsWith('/finalize') && method === 'POST') {
    return ok({ run: { id: 'run-1', status: 'finalized' } });
  }

  if (path.endsWith('/report-definitions') && method === 'GET') {
    return ok({
      items: fakeDb.reportDefinitions,
      page: 1,
      pageSize: 20,
      total: fakeDb.reportDefinitions.length,
    });
  }
  if (path.endsWith('/report-runs') && method === 'GET') {
    return ok({ items: fakeDb.reportRuns, page: 1, pageSize: 20, total: fakeDb.reportRuns.length });
  }
  if (path.endsWith('/report-runs') && method === 'POST') {
    fakeDb.reportRuns.unshift({
      id: 'rr-2',
      report_key: 'expense_summary',
      report_sensitivity: 'normal',
      status: 'completed',
    });
    return created({ run: { id: 'rr-2' } });
  }
  if (path.includes('/report-runs/') && method === 'GET') {
    return ok({ run: { id: 'rr-2', result_json: JSON.stringify({ total: 1 }) } });
  }

  if (path.startsWith(`/tenants/${alphaTenantId}/audit-events`) && method === 'GET') {
    return ok({
      items: fakeDb.auditEvents,
      page: 1,
      pageSize: 20,
      total: fakeDb.auditEvents.length,
    });
  }

  throw new Error(`Unhandled route in test: ${method} ${path}`);
});

beforeEach(() => {
  vi.restoreAllMocks();
  fakeDb = createFakeDb();
  vi.stubGlobal('fetch', routeMock);
});

describe('Phase 7 frontend', () => {
  it('renders login when auth check is unauthorized and supports sign-in flow', async () => {
    routeMock.mockImplementationOnce(() => denied(401, 'Authentication failed', 'AUTH_FAILED'));

    render(<App />);
    expect(await screen.findByText('Atlas Access Console')).toBeTruthy();

    const email = screen.getByLabelText('Email');
    const password = screen.getByLabelText('Password');
    fireEvent.change(email, { target: { value: 'admin@example.com' } });
    fireEvent.change(password, { target: { value: 'Password123!' } });
    fireEvent.click(screen.getByText('Sign In'));

    await screen.findByText('Tenant Security Posture');
  });

  it('shows all module navigation and switches tenant with state reset', async () => {
    render(<App />);
    await screen.findByText('Tenant Security Posture');

    fireEvent.click(screen.getByText('Payroll & Reporting'));
    await screen.findByText('My Payroll');

    fireEvent.change(screen.getByLabelText('Active tenant'), {
      target: { value: betaTenantId },
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Selected Run').value).toBe('');
    });
  });

  it('supports administration forms and assignment revocation paths', async () => {
    render(<App />);
    await screen.findByText('Tenant Security Posture');

    fireEvent.click(screen.getByText('Admin'));
    await screen.findByText('Members');

    fireEvent.change(screen.getByLabelText('Display Name'), { target: { value: 'New User' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Password123!' } });
    fireEvent.click(screen.getByText('Create Member'));

    fireEvent.change(screen.getByLabelText('Unit Name'), { target: { value: 'Ops' } });
    fireEvent.click(screen.getByText('Create Org Unit'));

    fireEvent.change(screen.getByLabelText('Role Name'), { target: { value: 'Custom Role' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Role Desc' } });
    fireEvent.change(screen.getByLabelText('Permission Keys (comma-separated)'), {
      target: { value: 'expense:read' },
    });
    fireEvent.click(screen.getByText('Create Role'));

    fireEvent.change(screen.getByLabelText('Membership'), {
      target: { value: 'm-alpha-admin' },
    });
    fireEvent.change(screen.getByLabelText('Role'), {
      target: { value: 'r-1' },
    });
    fireEvent.click(screen.getByText('Create Assignment'));

    const revokeButtons = screen.getAllByText('Revoke');
    fireEvent.click(revokeButtons[0]);

    await waitFor(() => {
      expect(routeMock).toHaveBeenCalled();
    });
  });

  it('supports expense/invoice/workflow/notification and safe linked denial', async () => {
    render(<App />);
    await screen.findByText('Tenant Security Posture');

    fireEvent.click(screen.getByText('Expenses & Invoices'));
    await screen.findByText('Expenses');

    fireEvent.change(screen.getByPlaceholderText('1200.00'), { target: { value: '10.00' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Taxi to client' } });
    fireEvent.click(screen.getByText('Create Expense'));

    fireEvent.click(screen.getAllByText('Submit')[0]);
    const approveButtons = screen.getAllByText('Approve');
    fireEvent.click(approveButtons[1]);

    fireEvent.click(screen.getByText('Workflow & Notifications'));
    await screen.findByText('Workflow Inbox');
    fireEvent.click(screen.getByText('Mark Read'));
    fireEvent.click(screen.getByText('Open invoice'));

    await screen.findByText('Linked resource is no longer available in your scope.');
  });

  it('supports payroll/reporting and audit filters plus logout', async () => {
    render(<App />);
    await screen.findByText('Tenant Security Posture');

    fireEvent.click(screen.getByText('Payroll & Reporting'));
    await screen.findByText('Payroll Administration');

    fireEvent.change(screen.getByLabelText('Period Start'), { target: { value: '2026-06-01' } });
    fireEvent.change(screen.getByLabelText('Period End'), { target: { value: '2026-06-30' } });
    fireEvent.click(screen.getByText('Create Payroll Run'));

    fireEvent.change(screen.getByLabelText('Selected Run'), { target: { value: 'run-1' } });
    fireEvent.change(screen.getByLabelText('Membership ID'), {
      target: { value: 'm-alpha-employee' },
    });
    fireEvent.change(screen.getByLabelText('Gross'), { target: { value: '1000.00' } });
    fireEvent.change(screen.getByLabelText('Deductions'), { target: { value: '200.00' } });
    fireEvent.change(screen.getByLabelText('Net'), { target: { value: '800.00' } });
    fireEvent.click(screen.getByText('Add Entry'));

    fireEvent.change(screen.getByLabelText('Report'), {
      target: { value: 'expense_summary' },
    });
    fireEvent.click(screen.getByText('Run Report'));
    fireEvent.click(screen.getByText('Open'));
    await screen.findByText('Run rr-2');

    fireEvent.click(screen.getByText('Audit'));
    await screen.findByText('Audit Events');
    fireEvent.click(screen.getByText('Search'));
    await screen.findByText('expense.create');

    fireEvent.click(screen.getByText('Logout'));
    await screen.findByText('Sign In');
  });
});
