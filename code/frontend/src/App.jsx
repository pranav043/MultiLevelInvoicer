import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, createApiClient } from './lib/api-client.js';
import { formatMinorMoney, parseMajorMoney } from './lib/money.js';

const NAV_ITEMS = [
  { id: 'home', label: 'Home' },
  { id: 'admin', label: 'Admin' },
  { id: 'expenses', label: 'Expenses & Invoices' },
  { id: 'workflow', label: 'Workflow & Notifications' },
  { id: 'payroll', label: 'Payroll & Reporting', sensitive: true },
  { id: 'audit', label: 'Audit' },
];

const PERMISSION_HINTS = [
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
];

const baseUrl = import.meta.env.VITE_API_URL || '/api';

const getErrorBanner = (error) => {
  if (!(error instanceof ApiError)) {
    return {
      kind: 'danger',
      title: 'Unexpected error',
      message: 'Something unexpected happened. Please retry the action.',
      correlationId: null,
    };
  }

  if (error.status === 401) {
    return {
      kind: 'warning',
      title: 'Session expired',
      message: 'Please sign in again to continue.',
      correlationId: error.correlationId,
    };
  }

  if (error.status === 403) {
    return {
      kind: 'warning',
      title: 'Forbidden',
      message: 'Your current role does not permit this action.',
      correlationId: error.correlationId,
    };
  }

  if (error.status === 404) {
    return {
      kind: 'warning',
      title: 'Not found',
      message: 'The resource is unavailable in your current tenant scope.',
      correlationId: error.correlationId,
    };
  }

  if (error.status === 409) {
    return {
      kind: 'warning',
      title: 'Conflict',
      message: error.message,
      correlationId: error.correlationId,
    };
  }

  if (error.status === 400) {
    return {
      kind: 'warning',
      title: 'Validation failed',
      message: error.message,
      correlationId: error.correlationId,
    };
  }

  return {
    kind: 'danger',
    title: 'Request failed',
    message: error.message,
    correlationId: error.correlationId,
  };
};

const parseCsv = (value) =>
  String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const permissionRisk = (key) => {
  if (key.includes('run_sensitive') || key.includes('finalize')) {
    return 'high';
  }
  if (key.includes('manage') || key.includes('approve')) {
    return 'medium';
  }
  return 'low';
};

const parseJson = (value) => {
  if (!value) {
    return null;
  }
  try {
    return JSON.parse(value);
  } catch (_error) {
    return null;
  }
};

const StatusBadge = ({ children, tone = 'neutral' }) => (
  <span className={`pill ${tone}`}>{children}</span>
);

const Section = ({ title, subtitle, children, sensitive = false }) => (
  <section className={`panel ${sensitive ? 'panel-sensitive' : ''}`}>
    <header className="panel-header">
      <div>
        <h2>{title}</h2>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {sensitive ? <StatusBadge tone="danger">Sensitive</StatusBadge> : null}
    </header>
    {children}
  </section>
);

const ActionError = ({ error }) => {
  if (!error) {
    return null;
  }
  return <p className="inline-error">{error}</p>;
};

const ResourceLink = ({ notification, onOpen }) => {
  if (!notification.resource_type || !notification.resource_id) {
    return <span className="muted">No linked resource</span>;
  }
  return (
    <button className="ghost" onClick={() => onOpen(notification)}>
      Open {notification.resource_type}
    </button>
  );
};

export default function App() {
  const bannerRef = useRef(null);
  const [phase, setPhase] = useState('loading');
  const [session, setSession] = useState(null);
  const [csrfToken, setCsrfToken] = useState('');
  const [activeView, setActiveView] = useState('home');
  const [banner, setBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const [permissionHints, setPermissionHints] = useState({});

  const [memberships, setMemberships] = useState([]);
  const [orgUnits, setOrgUnits] = useState([]);
  const [roles, setRoles] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [assignments, setAssignments] = useState([]);

  const [expenses, setExpenses] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [expenseActionError, setExpenseActionError] = useState('');
  const [invoiceActionError, setInvoiceActionError] = useState('');

  const [tasks, setTasks] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [notificationLinkResult, setNotificationLinkResult] = useState('');

  const [myPayroll, setMyPayroll] = useState([]);
  const [payrollRuns, setPayrollRuns] = useState([]);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [payrollEntries, setPayrollEntries] = useState([]);

  const [reportDefinitions, setReportDefinitions] = useState([]);
  const [reportRuns, setReportRuns] = useState([]);
  const [currentReportRun, setCurrentReportRun] = useState(null);

  const [auditItems, setAuditItems] = useState([]);

  const [loginForm, setLoginForm] = useState({ email: '', password: '' });
  const [tenantSelection, setTenantSelection] = useState('');

  const [memberForm, setMemberForm] = useState({
    email: '',
    displayName: '',
    password: '',
    status: 'active',
    employeeRef: '',
    orgUnitId: '',
    isTenantAdmin: false,
  });
  const [orgForm, setOrgForm] = useState({ name: '', parentId: '' });
  const [roleForm, setRoleForm] = useState({ name: '', description: '', permissionKeys: '' });
  const [assignmentForm, setAssignmentForm] = useState({
    membershipId: '',
    roleId: '',
    scopeType: 'tenant',
    scopeOrgUnitId: '',
    includeDescendants: false,
  });

  const [expenseForm, setExpenseForm] = useState({ amount: '', currency: 'USD', description: '' });
  const [invoiceForm, setInvoiceForm] = useState({ amount: '', currency: 'USD', vendorName: '' });

  const [payrollRunForm, setPayrollRunForm] = useState({
    periodStart: '',
    periodEnd: '',
    currency: 'USD',
  });
  const [payrollEntryForm, setPayrollEntryForm] = useState({
    membershipId: '',
    gross: '',
    deductions: '',
    net: '',
  });
  const [reportForm, setReportForm] = useState({ reportKey: '', dateFrom: '', dateTo: '' });
  const [auditFilter, setAuditFilter] = useState({ action: '', outcome: '', actorType: '' });

  const api = useMemo(
    () =>
      createApiClient({
        getBaseUrl: () => baseUrl,
        getCsrfToken: () => csrfToken,
      }),
    [csrfToken]
  );

  const resetSensitiveState = () => {
    setMyPayroll([]);
    setPayrollRuns([]);
    setPayrollEntries([]);
    setSelectedRunId('');
    setReportRuns([]);
    setCurrentReportRun(null);
    setNotificationLinkResult('');
  };

  const activeTenant = session?.activeTenant?.tenantId || '';
  const activeMembershipId = session?.activeTenant?.membershipId || '';

  const can = (permissionKey) => Boolean(permissionHints[permissionKey]);

  const setBannerFromError = (error) => {
    const detail = getErrorBanner(error);
    setBanner(detail);

    if (error instanceof ApiError && error.status === 401) {
      setPhase('unauthenticated');
      setSession(null);
      setCsrfToken('');
      resetSensitiveState();
    }
  };

  const clearBanner = () => setBanner(null);

  useEffect(() => {
    if (banner && bannerRef.current) {
      bannerRef.current.focus();
    }
  }, [banner]);

  const withBusy = async (work) => {
    setBusy(true);
    try {
      return await work();
    } finally {
      setBusy(false);
    }
  };

  const loadPermissionHints = async (tenantId, freshCsrfToken) => {
    if (!tenantId) {
      setPermissionHints({});
      return;
    }

    // Use freshCsrfToken when provided (avoids React state timing lag after setCsrfToken).
    // Build a one-shot client with the correct token if it differs from current state.
    const tokenToUse = freshCsrfToken ?? csrfToken;
    const checkClient =
      tokenToUse !== csrfToken
        ? createApiClient({ getBaseUrl: () => baseUrl, getCsrfToken: () => tokenToUse })
        : api;

    const checks = await Promise.all(
      PERMISSION_HINTS.map(async (permissionKey) => {
        try {
          const response = await checkClient.post(`/tenants/${tenantId}/authz/check`, {
            permissionKey,
          });
          return [permissionKey, Boolean(response.data?.allowed)];
        } catch (_error) {
          return [permissionKey, false];
        }
      })
    );

    setPermissionHints(Object.fromEntries(checks));
  };

  const loadMe = async () => {
    try {
      const me = await api.get('/auth/me');
      setSession(me.data);
      // Restore CSRF token from the session — critical after a page refresh
      if (me.data?.csrfToken) {
        setCsrfToken(me.data.csrfToken);
      }
      if (me.data?.activeTenant?.tenantId) {
        setTenantSelection(me.data.activeTenant.tenantId);
        await loadPermissionHints(me.data.activeTenant.tenantId, me.data.csrfToken);
      }
      setPhase('ready');
      return me.data;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setPhase('unauthenticated');
        setSession(null);
        return null;
      }
      setBannerFromError(error);
      setPhase('unauthenticated');
      return null;
    }
  };

  useEffect(() => {
    void loadMe();
  }, []);

  const refreshAdmin = async () => {
    if (!activeTenant) {
      return;
    }

    const calls = [
      api.get(`/tenants/${activeTenant}/memberships`),
      api.get(`/tenants/${activeTenant}/org-units`),
      api.get(`/tenants/${activeTenant}/roles`),
      api.get(`/permissions`),
      api.get(`/tenants/${activeTenant}/assignments`),
    ];

    const [memberRes, orgRes, roleRes, permissionRes, assignmentRes] =
      await Promise.allSettled(calls);

    if (memberRes.status === 'fulfilled') {
      setMemberships(memberRes.value.data?.items || []);
    }
    if (orgRes.status === 'fulfilled') {
      setOrgUnits(orgRes.value.data?.items || []);
    }
    if (roleRes.status === 'fulfilled') {
      setRoles(roleRes.value.data?.items || []);
    }
    if (permissionRes.status === 'fulfilled') {
      setPermissions(permissionRes.value.data?.items || []);
    }
    if (assignmentRes.status === 'fulfilled') {
      setAssignments(assignmentRes.value.data?.items || []);
    }
  };

  const refreshExpenseInvoice = async () => {
    if (!activeTenant) {
      return;
    }
    const [expenseRes, invoiceRes] = await Promise.allSettled([
      api.get(`/tenants/${activeTenant}/expenses`),
      api.get(`/tenants/${activeTenant}/invoices`),
    ]);

    if (expenseRes.status === 'fulfilled') {
      setExpenses(expenseRes.value.data?.items || []);
    }
    if (invoiceRes.status === 'fulfilled') {
      setInvoices(invoiceRes.value.data?.items || []);
    }
  };

  const refreshWorkflowNotifications = async () => {
    if (!activeTenant) {
      return;
    }
    const [taskRes, notificationRes] = await Promise.allSettled([
      api.get(`/tenants/${activeTenant}/workflow-tasks`),
      api.get(`/tenants/${activeTenant}/notifications`),
    ]);

    if (taskRes.status === 'fulfilled') {
      setTasks(taskRes.value.data?.items || []);
    }
    if (notificationRes.status === 'fulfilled') {
      setNotifications(notificationRes.value.data?.items || []);
    }
  };

  const refreshPayrollReporting = async () => {
    if (!activeTenant) {
      return;
    }
    const [selfRes, runRes, defRes, reportRunRes] = await Promise.allSettled([
      api.get(`/tenants/${activeTenant}/my-payroll`),
      api.get(`/tenants/${activeTenant}/payroll-runs`),
      api.get(`/tenants/${activeTenant}/report-definitions`),
      api.get(`/tenants/${activeTenant}/report-runs`),
    ]);

    if (selfRes.status === 'fulfilled') {
      setMyPayroll(selfRes.value.data?.items || []);
    }
    if (runRes.status === 'fulfilled') {
      setPayrollRuns(runRes.value.data?.items || []);
    }
    if (defRes.status === 'fulfilled') {
      const defs = defRes.value.data?.items || [];
      setReportDefinitions(defs);
      if (!reportForm.reportKey && defs.length > 0) {
        setReportForm((current) => ({ ...current, reportKey: defs[0].key }));
      }
    }
    if (reportRunRes.status === 'fulfilled') {
      setReportRuns(reportRunRes.value.data?.items || []);
    }
  };

  const refreshAudit = async () => {
    if (!activeTenant) {
      return;
    }

    const query = new URLSearchParams();
    if (auditFilter.action) {
      query.set('action', auditFilter.action);
    }
    if (auditFilter.outcome) {
      query.set('outcome', auditFilter.outcome);
    }
    if (auditFilter.actorType) {
      query.set('actorType', auditFilter.actorType);
    }

    const suffix = query.size ? `?${query.toString()}` : '';
    const response = await api.get(`/tenants/${activeTenant}/audit-events${suffix}`);
    setAuditItems(response.data?.items || []);
  };

  useEffect(() => {
    if (phase !== 'ready' || !activeTenant) {
      return;
    }

    if (activeView === 'admin') {
      void refreshAdmin().catch(setBannerFromError);
    }
    if (activeView === 'expenses') {
      void refreshExpenseInvoice().catch(setBannerFromError);
    }
    if (activeView === 'workflow') {
      void refreshWorkflowNotifications().catch(setBannerFromError);
    }
    if (activeView === 'payroll') {
      void refreshPayrollReporting().catch(setBannerFromError);
    }
    if (activeView === 'audit') {
      void refreshAudit().catch(setBannerFromError);
    }
  }, [phase, activeView, activeTenant]);

  useEffect(() => {
    if (!activeTenant || !selectedRunId) {
      setPayrollEntries([]);
      return;
    }

    void api
      .get(`/tenants/${activeTenant}/payroll-runs/${selectedRunId}/entries`)
      .then((response) => setPayrollEntries(response.data?.items || []))
      .catch((error) => {
        setPayrollEntries([]);
        setBannerFromError(error);
      });
  }, [activeTenant, selectedRunId]);

  const onLogin = async (event) => {
    event.preventDefault();
    clearBanner();

    await withBusy(async () => {
      const login = await api.post('/auth/login', loginForm);
      setCsrfToken(login.data?.csrfToken || '');
      setLoginForm({ email: '', password: '' });
      const me = await loadMe();
      if (me?.activeTenant?.tenantId) {
        setTenantSelection(me.activeTenant.tenantId);
      }
    }).catch(setBannerFromError);
  };

  const onLogout = async () => {
    clearBanner();
    await withBusy(async () => {
      await api.post('/auth/logout', {});
      setCsrfToken('');
      setSession(null);
      setPhase('unauthenticated');
      setTenantSelection('');
      setPermissionHints({});
      resetSensitiveState();
    }).catch(setBannerFromError);
  };

  const onSelectTenant = async (tenantId) => {
    if (!tenantId) {
      return;
    }
    clearBanner();

    await withBusy(async () => {
      const response = await api.post('/auth/active-tenant', { tenantId });
      const freshCsrf = response.data?.csrfToken || csrfToken;
      setCsrfToken(freshCsrf);
      setTenantSelection(tenantId);
      await loadPermissionHints(tenantId, freshCsrf);
      await loadMe();
      resetSensitiveState();
      setExpenseActionError('');
      setInvoiceActionError('');
      setNotificationLinkResult('');
    }).catch(setBannerFromError);
  };

  const submitMemberCreate = async (event) => {
    event.preventDefault();
    clearBanner();
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/memberships`, {
        email: memberForm.email,
        displayName: memberForm.displayName,
        password: memberForm.password,
        status: memberForm.status,
        employeeRef: memberForm.employeeRef || null,
        orgUnitId: memberForm.orgUnitId || null,
        isTenantAdmin: memberForm.isTenantAdmin,
      });
      setMemberForm({
        email: '',
        displayName: '',
        password: '',
        status: 'active',
        employeeRef: '',
        orgUnitId: '',
        isTenantAdmin: false,
      });
      await refreshAdmin();
    }).catch(setBannerFromError);
  };

  const updateMembershipStatus = async (membershipId, status) => {
    clearBanner();
    await withBusy(async () => {
      await api.patch(`/tenants/${activeTenant}/memberships/${membershipId}/status`, { status });
      await refreshAdmin();
    }).catch(setBannerFromError);
  };

  const submitOrgCreate = async (event) => {
    event.preventDefault();
    clearBanner();
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/org-units`, {
        name: orgForm.name,
        parentId: orgForm.parentId || null,
      });
      setOrgForm({ name: '', parentId: '' });
      await refreshAdmin();
    }).catch(setBannerFromError);
  };

  const archiveOrg = async (orgUnitId) => {
    clearBanner();
    await withBusy(async () => {
      await api.patch(`/tenants/${activeTenant}/org-units/${orgUnitId}/archive`, {});
      await refreshAdmin();
    }).catch(setBannerFromError);
  };

  const submitRoleCreate = async (event) => {
    event.preventDefault();
    clearBanner();
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/roles`, {
        name: roleForm.name,
        description: roleForm.description,
        permissionKeys: parseCsv(roleForm.permissionKeys),
      });
      setRoleForm({ name: '', description: '', permissionKeys: '' });
      await refreshAdmin();
    }).catch(setBannerFromError);
  };

  const submitAssignmentCreate = async (event) => {
    event.preventDefault();
    clearBanner();
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/assignments`, {
        membershipId: assignmentForm.membershipId,
        roleId: assignmentForm.roleId,
        scopeType: assignmentForm.scopeType,
        scopeOrgUnitId:
          assignmentForm.scopeType === 'org_unit' ? assignmentForm.scopeOrgUnitId : null,
        includeDescendants:
          assignmentForm.scopeType === 'org_unit' ? assignmentForm.includeDescendants : false,
      });
      setAssignmentForm({
        membershipId: '',
        roleId: '',
        scopeType: 'tenant',
        scopeOrgUnitId: '',
        includeDescendants: false,
      });
      await loadPermissionHints(activeTenant);
      await refreshAdmin();
    }).catch(setBannerFromError);
  };

  const revokeAssignment = async (assignmentId) => {
    clearBanner();
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/assignments/${assignmentId}/revoke`, {});
      await loadPermissionHints(activeTenant);
      await refreshAdmin();
    }).catch(setBannerFromError);
  };

  const submitExpenseCreate = async (event) => {
    event.preventDefault();
    clearBanner();
    setExpenseActionError('');
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/expenses`, {
        amountMinor: parseMajorMoney(expenseForm.amount),
        currency: expenseForm.currency,
        description: expenseForm.description,
      });
      setExpenseForm({ amount: '', currency: 'USD', description: '' });
      await refreshExpenseInvoice();
    }).catch((error) => {
      setExpenseActionError(getErrorBanner(error).message);
      setBannerFromError(error);
    });
  };

  const submitInvoiceCreate = async (event) => {
    event.preventDefault();
    clearBanner();
    setInvoiceActionError('');
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/invoices`, {
        amountMinor: parseMajorMoney(invoiceForm.amount),
        currency: invoiceForm.currency,
        vendorName: invoiceForm.vendorName,
      });
      setInvoiceForm({ amount: '', currency: 'USD', vendorName: '' });
      await refreshExpenseInvoice();
    }).catch((error) => {
      setInvoiceActionError(getErrorBanner(error).message);
      setBannerFromError(error);
    });
  };

  const expenseAction = async (expenseId, action) => {
    setExpenseActionError('');
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/expenses/${expenseId}/${action}`, {});
      await refreshExpenseInvoice();
    }).catch((error) => {
      setExpenseActionError(getErrorBanner(error).message);
      setBannerFromError(error);
    });
  };

  const invoiceAction = async (invoiceId, action) => {
    setInvoiceActionError('');
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/invoices/${invoiceId}/${action}`, {});
      await refreshExpenseInvoice();
    }).catch((error) => {
      setInvoiceActionError(getErrorBanner(error).message);
      setBannerFromError(error);
    });
  };

  const workflowAction = async (taskId, action) => {
    clearBanner();
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/workflow-tasks/${taskId}/${action}`, {});
      await refreshWorkflowNotifications();
      await refreshExpenseInvoice();
    }).catch(setBannerFromError);
  };

  const markNotificationRead = async (notificationId) => {
    clearBanner();
    await withBusy(async () => {
      await api.patch(`/tenants/${activeTenant}/notifications/${notificationId}/read`, {});
      await refreshWorkflowNotifications();
    }).catch(setBannerFromError);
  };

  const openNotificationResource = async (notification) => {
    setNotificationLinkResult('');
    const map = {
      expense: `/tenants/${activeTenant}/expenses/${notification.resource_id}`,
      invoice: `/tenants/${activeTenant}/invoices/${notification.resource_id}`,
      payroll: `/tenants/${activeTenant}/payroll-runs/${notification.resource_id}`,
      report_run: `/tenants/${activeTenant}/report-runs/${notification.resource_id}`,
    };
    const path = map[notification.resource_type];

    if (!path) {
      setNotificationLinkResult('Linked resource type is unsupported in UI navigation.');
      return;
    }

    await withBusy(async () => {
      await api.get(path);
      setNotificationLinkResult('Linked resource is accessible in current scope.');
    }).catch((error) => {
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
        setNotificationLinkResult('Linked resource is no longer available in your scope.');
      }
      setBannerFromError(error);
    });
  };

  const createPayrollRun = async (event) => {
    event.preventDefault();
    clearBanner();
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/payroll-runs`, payrollRunForm);
      setPayrollRunForm({ periodStart: '', periodEnd: '', currency: 'USD' });
      await refreshPayrollReporting();
    }).catch(setBannerFromError);
  };

  const addPayrollEntry = async (event) => {
    event.preventDefault();
    if (!selectedRunId) {
      setBanner({ kind: 'warning', title: 'Run required', message: 'Choose a payroll run first.' });
      return;
    }
    clearBanner();
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/payroll-runs/${selectedRunId}/entries`, {
        membershipId: payrollEntryForm.membershipId,
        grossMinor: parseMajorMoney(payrollEntryForm.gross),
        deductionsMinor: parseMajorMoney(payrollEntryForm.deductions),
        netMinor: parseMajorMoney(payrollEntryForm.net),
      });
      setPayrollEntryForm({ membershipId: '', gross: '', deductions: '', net: '' });
      const entriesResponse = await api.get(
        `/tenants/${activeTenant}/payroll-runs/${selectedRunId}/entries`
      );
      setPayrollEntries(entriesResponse.data?.items || []);
      await refreshPayrollReporting();
    }).catch(setBannerFromError);
  };

  const finalizePayrollRun = async (runId) => {
    clearBanner();
    await withBusy(async () => {
      await api.post(`/tenants/${activeTenant}/payroll-runs/${runId}/finalize`, {});
      await refreshPayrollReporting();
      if (selectedRunId === runId) {
        const entriesResponse = await api.get(
          `/tenants/${activeTenant}/payroll-runs/${runId}/entries`
        );
        setPayrollEntries(entriesResponse.data?.items || []);
      }
    }).catch(setBannerFromError);
  };

  const runReport = async (event) => {
    event.preventDefault();
    clearBanner();
    await withBusy(async () => {
      const parameters = {};
      if (reportForm.dateFrom) {
        parameters.dateFrom = reportForm.dateFrom;
      }
      if (reportForm.dateTo) {
        parameters.dateTo = reportForm.dateTo;
      }
      const created = await api.post(`/tenants/${activeTenant}/report-runs`, {
        reportKey: reportForm.reportKey,
        parameters,
      });
      const runId = created.data?.run?.id;
      if (runId) {
        const detail = await api.get(`/tenants/${activeTenant}/report-runs/${runId}`);
        setCurrentReportRun(detail.data?.run || null);
      }
      await refreshPayrollReporting();
    }).catch(setBannerFromError);
  };

  const inspectReportRun = async (runId) => {
    clearBanner();
    await withBusy(async () => {
      const detail = await api.get(`/tenants/${activeTenant}/report-runs/${runId}`);
      setCurrentReportRun(detail.data?.run || null);
    }).catch(setBannerFromError);
  };

  const onAuditFilter = async (event) => {
    event.preventDefault();
    clearBanner();
    await withBusy(async () => {
      await refreshAudit();
    }).catch(setBannerFromError);
  };

  const renderLogin = () => (
    <main className="auth-shell">
      <div className="auth-card">
        <h1>Atlas Access Console</h1>
        <p>
          Use your existing account to continue. Session credentials stay in secure HTTP-only
          cookies.
        </p>
        <form onSubmit={onLogin} className="stack">
          <label>
            Email
            <input
              required
              type="email"
              value={loginForm.email}
              onChange={(event) => setLoginForm((s) => ({ ...s, email: event.target.value }))}
            />
          </label>
          <label>
            Password
            <input
              required
              type="password"
              value={loginForm.password}
              onChange={(event) => setLoginForm((s) => ({ ...s, password: event.target.value }))}
            />
          </label>
          <button disabled={busy} type="submit">
            {busy ? 'Signing In...' : 'Sign In'}
          </button>
        </form>
      </div>
    </main>
  );

  const renderAdmin = () => (
    <div className="grid-two">
      <Section title="Members" subtitle="Create and manage tenant memberships.">
        <form className="stack" onSubmit={submitMemberCreate}>
          <label>
            Display Name
            <input
              required
              value={memberForm.displayName}
              onChange={(event) =>
                setMemberForm((s) => ({ ...s, displayName: event.target.value }))
              }
            />
          </label>
          <label>
            Email
            <input
              required
              type="email"
              value={memberForm.email}
              onChange={(event) => setMemberForm((s) => ({ ...s, email: event.target.value }))}
            />
          </label>
          <label>
            Password
            <input
              required
              type="password"
              value={memberForm.password}
              onChange={(event) => setMemberForm((s) => ({ ...s, password: event.target.value }))}
            />
          </label>
          <label>
            Employee Ref
            <input
              value={memberForm.employeeRef}
              onChange={(event) =>
                setMemberForm((s) => ({ ...s, employeeRef: event.target.value }))
              }
            />
          </label>
          <label>
            Org Unit
            <select
              value={memberForm.orgUnitId}
              onChange={(event) => setMemberForm((s) => ({ ...s, orgUnitId: event.target.value }))}
            >
              <option value="">None</option>
              {orgUnits.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select
              value={memberForm.status}
              onChange={(event) => setMemberForm((s) => ({ ...s, status: event.target.value }))}
            >
              <option value="active">active</option>
              <option value="suspended">suspended</option>
            </select>
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={memberForm.isTenantAdmin}
              onChange={(event) =>
                setMemberForm((s) => ({ ...s, isTenantAdmin: event.target.checked }))
              }
            />
            Tenant admin
          </label>
          <button type="submit" disabled={busy || !can('membership:manage')}>
            Create Member
          </button>
        </form>

        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Status</th>
              <th>Org</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {memberships.map((item) => (
              <tr key={item.id}>
                <td>{item.display_name || item.user_id}</td>
                <td>{item.status}</td>
                <td>{item.org_unit_id ? (orgUnits.find((u) => u.id === item.org_unit_id)?.name || item.org_unit_id) : 'none'}</td>
                <td>
                  <button
                    className="ghost"
                    disabled={busy || !can('membership:manage')}
                    onClick={() =>
                      updateMembershipStatus(
                        item.id,
                        item.status === 'active' ? 'suspended' : 'active'
                      )
                    }
                  >
                    {item.status === 'active' ? 'Suspend' : 'Activate'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Org Units" subtitle="Create hierarchy and archive units safely.">
        <form className="stack" onSubmit={submitOrgCreate}>
          <label>
            Unit Name
            <input
              required
              value={orgForm.name}
              onChange={(event) => setOrgForm((s) => ({ ...s, name: event.target.value }))}
            />
          </label>
          <label>
            Parent
            <select
              value={orgForm.parentId}
              onChange={(event) => setOrgForm((s) => ({ ...s, parentId: event.target.value }))}
            >
              <option value="">Root</option>
              {orgUnits.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy || !can('org_unit:manage')}>
            Create Org Unit
          </button>
        </form>
        <ul className="list">
          {orgUnits.map((unit) => (
            <li key={unit.id} className="row-between">
              <span>
                {unit.name} <span className="muted">({unit.status})</span>
              </span>
              <button
                className="ghost"
                disabled={busy || !can('org_unit:manage') || unit.status === 'archived'}
                onClick={() => archiveOrg(unit.id)}
              >
                Archive
              </button>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Roles" subtitle="Manage role definitions and permission risk.">
        <form className="stack" onSubmit={submitRoleCreate}>
          <label>
            Role Name
            <input
              required
              value={roleForm.name}
              onChange={(event) => setRoleForm((s) => ({ ...s, name: event.target.value }))}
            />
          </label>
          <label>
            Description
            <input
              required
              value={roleForm.description}
              onChange={(event) => setRoleForm((s) => ({ ...s, description: event.target.value }))}
            />
          </label>
          <label>
            Permission Keys (comma-separated)
            <textarea
              value={roleForm.permissionKeys}
              onChange={(event) =>
                setRoleForm((s) => ({ ...s, permissionKeys: event.target.value }))
              }
            />
          </label>
          <button type="submit" disabled={busy || !can('role:manage')}>
            Create Role
          </button>
        </form>
        <table>
          <thead>
            <tr>
              <th>Role</th>
              <th>Status</th>
              <th>System</th>
            </tr>
          </thead>
          <tbody>
            {roles.map((role) => (
              <tr key={role.id}>
                <td>{role.name}</td>
                <td>{role.status}</td>
                <td>{role.is_system ? 'yes' : 'no'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3>Permission Catalog</h3>
        <ul className="chips">
          {permissions.map((permission) => (
            <li key={permission.key}>
              <span>{permission.key}</span>
              <StatusBadge tone={permissionRisk(permission.key)}>
                {permissionRisk(permission.key)}
              </StatusBadge>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Assignments" subtitle="Scoped grants with tenant/org/own shapes.">
        <form className="stack" onSubmit={submitAssignmentCreate}>
          <label>
            Membership
            <select
              required
              value={assignmentForm.membershipId}
              onChange={(event) =>
                setAssignmentForm((s) => ({ ...s, membershipId: event.target.value }))
              }
            >
              <option value="">Select membership</option>
              {memberships.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.display_name || item.id}
                </option>
              ))}
            </select>
          </label>
          <label>
            Role
            <select
              required
              value={assignmentForm.roleId}
              onChange={(event) => setAssignmentForm((s) => ({ ...s, roleId: event.target.value }))}
            >
              <option value="">Select role</option>
              {roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Scope
            <select
              value={assignmentForm.scopeType}
              onChange={(event) =>
                setAssignmentForm((s) => ({
                  ...s,
                  scopeType: event.target.value,
                  scopeOrgUnitId: event.target.value === 'org_unit' ? s.scopeOrgUnitId : '',
                  includeDescendants:
                    event.target.value === 'org_unit' ? s.includeDescendants : false,
                }))
              }
            >
              <option value="tenant">tenant</option>
              <option value="org_unit">org_unit</option>
              <option value="own">own</option>
            </select>
          </label>
          {assignmentForm.scopeType === 'org_unit' ? (
            <>
              <label>
                Scope Org Unit
                <select
                  required
                  value={assignmentForm.scopeOrgUnitId}
                  onChange={(event) =>
                    setAssignmentForm((s) => ({ ...s, scopeOrgUnitId: event.target.value }))
                  }
                >
                  <option value="">Select org unit</option>
                  {orgUnits.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={assignmentForm.includeDescendants}
                  onChange={(event) =>
                    setAssignmentForm((s) => ({ ...s, includeDescendants: event.target.checked }))
                  }
                />
                Include descendants (default false)
              </label>
            </>
          ) : null}
          <button type="submit" disabled={busy || !can('assignment:manage')}>
            Create Assignment
          </button>
        </form>

        <table>
          <thead>
            <tr>
              <th>Assignment</th>
              <th>Scope</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {assignments.map((item) => (
              <tr key={item.id}>
                <td>{item.role_name || item.role_id}</td>
                <td>
                  {item.scope_type}
                  {item.scope_org_unit_id ? `:${item.scope_org_unit_id}` : ''}
                </td>
                <td>{item.status}</td>
                <td>
                  <button
                    className="ghost"
                    disabled={busy || !can('assignment:manage') || item.status === 'revoked'}
                    onClick={() => revokeAssignment(item.id)}
                  >
                    Revoke
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </div>
  );

  const renderExpenses = () => (
    <div className="grid-two">
      <Section title="Expenses" subtitle="Create, submit, approve, reject in scoped workflow.">
        <form onSubmit={submitExpenseCreate} className="stack">
          <label>
            Amount
            <input
              required
              placeholder="1200.00"
              value={expenseForm.amount}
              onChange={(event) => setExpenseForm((s) => ({ ...s, amount: event.target.value }))}
            />
          </label>
          <label>
            Currency
            <input
              required
              value={expenseForm.currency}
              onChange={(event) =>
                setExpenseForm((s) => ({ ...s, currency: event.target.value.toUpperCase() }))
              }
            />
          </label>
          <label>
            Description
            <textarea
              required
              value={expenseForm.description}
              onChange={(event) =>
                setExpenseForm((s) => ({ ...s, description: event.target.value }))
              }
            />
          </label>
          <button type="submit" disabled={busy || !can('expense:create')}>
            Create Expense
          </button>
        </form>
        <ActionError error={expenseActionError} />
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Status</th>
              <th>Amount</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {expenses.map((expense) => (
              <tr key={expense.id}>
                <td>{expense.id.slice(0, 8)}</td>
                <td>{expense.status}</td>
                <td>{formatMinorMoney(expense.amount_minor, expense.currency)}</td>
                <td className="actions">
                  <button
                    className="ghost"
                    disabled={busy || !can('expense:submit') || expense.status !== 'draft'}
                    onClick={() => expenseAction(expense.id, 'submit')}
                  >
                    Submit
                  </button>
                  <button
                    className="ghost"
                    disabled={busy || !can('expense:approve') || expense.status !== 'submitted'}
                    onClick={() => expenseAction(expense.id, 'approve')}
                  >
                    Approve
                  </button>
                  <button
                    className="ghost"
                    disabled={busy || !can('expense:approve') || expense.status !== 'submitted'}
                    onClick={() => expenseAction(expense.id, 'reject')}
                  >
                    Reject
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Invoices" subtitle="Parallel lifecycle with vendor + money controls.">
        <form onSubmit={submitInvoiceCreate} className="stack">
          <label>
            Vendor Name
            <input
              required
              value={invoiceForm.vendorName}
              onChange={(event) =>
                setInvoiceForm((s) => ({ ...s, vendorName: event.target.value }))
              }
            />
          </label>
          <label>
            Amount
            <input
              required
              placeholder="580.50"
              value={invoiceForm.amount}
              onChange={(event) => setInvoiceForm((s) => ({ ...s, amount: event.target.value }))}
            />
          </label>
          <label>
            Currency
            <input
              required
              value={invoiceForm.currency}
              onChange={(event) =>
                setInvoiceForm((s) => ({ ...s, currency: event.target.value.toUpperCase() }))
              }
            />
          </label>
          <button type="submit" disabled={busy || !can('invoice:create')}>
            Create Invoice
          </button>
        </form>
        <ActionError error={invoiceActionError} />
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Vendor</th>
              <th>Status</th>
              <th>Amount</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((invoice) => (
              <tr key={invoice.id}>
                <td>{invoice.id.slice(0, 8)}</td>
                <td>{invoice.vendor_name}</td>
                <td>{invoice.status}</td>
                <td>{formatMinorMoney(invoice.amount_minor, invoice.currency)}</td>
                <td className="actions">
                  <button
                    className="ghost"
                    disabled={busy || !can('invoice:submit') || invoice.status !== 'draft'}
                    onClick={() => invoiceAction(invoice.id, 'submit')}
                  >
                    Submit
                  </button>
                  <button
                    className="ghost"
                    disabled={busy || !can('invoice:approve') || invoice.status !== 'submitted'}
                    onClick={() => invoiceAction(invoice.id, 'approve')}
                  >
                    Approve
                  </button>
                  <button
                    className="ghost"
                    disabled={busy || !can('invoice:approve') || invoice.status !== 'submitted'}
                    onClick={() => invoiceAction(invoice.id, 'reject')}
                  >
                    Reject
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </div>
  );

  const renderWorkflow = () => (
    <div className="grid-two">
      <Section
        title="Workflow Inbox"
        subtitle="Act on delegated tasks with current-state validation."
      >
        <button className="ghost" onClick={() => refreshWorkflowNotifications()}>
          Refresh Inbox
        </button>
        <table>
          <thead>
            <tr>
              <th>Task</th>
              <th>Resource</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => (
              <tr key={task.id}>
                <td>{task.id.slice(0, 8)}</td>
                <td>
                  {task.resource_type}:{task.resource_id?.slice(0, 8)}
                </td>
                <td>{task.status}</td>
                <td className="actions">
                  <button
                    className="ghost"
                    disabled={busy || !can('workflow:act') || task.status !== 'pending'}
                    onClick={() => workflowAction(task.id, 'approve')}
                  >
                    Approve
                  </button>
                  <button
                    className="ghost"
                    disabled={busy || !can('workflow:act') || task.status !== 'pending'}
                    onClick={() => workflowAction(task.id, 'reject')}
                  >
                    Reject
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Notifications" subtitle="Recipient-specific feed with safe link traversal.">
        <button className="ghost" onClick={() => refreshWorkflowNotifications()}>
          Refresh Notifications
        </button>
        {notificationLinkResult ? <p className="support">{notificationLinkResult}</p> : null}
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th>Status</th>
              <th>Resource</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {notifications.map((note) => (
              <tr key={note.id}>
                <td>{note.title}</td>
                <td>{note.read_at ? 'read' : 'unread'}</td>
                <td>
                  {note.resource_type || 'none'}
                  {note.resource_id ? `:${note.resource_id.slice(0, 8)}` : ''}
                </td>
                <td className="actions">
                  <button className="ghost" onClick={() => markNotificationRead(note.id)}>
                    Mark Read
                  </button>
                  <ResourceLink notification={note} onOpen={openNotificationResource} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </div>
  );

  const renderPayroll = () => {
    const hasAnyPayrollAccess =
      can('payroll:read') ||
      can('payroll:create') ||
      can('payroll:update') ||
      can('payroll:finalize') ||
      can('reporting:run') ||
      can('reporting:run_sensitive');

    if (!hasAnyPayrollAccess) {
      return (
        <Section
          title="Payroll & Reporting"
          subtitle="Sensitive — requires explicit role assignment."
          sensitive
        >
          <p style={{ marginTop: '1rem' }}>
            Your current role does not include payroll or reporting permissions. Ask a Tenant
            Administrator to assign you the <strong>Payroll Administrator</strong>,{' '}
            <strong>Reporting Analyst</strong>, or <strong>Reporting Viewer</strong> role.
          </p>
        </Section>
      );
    }

    return (
    <div className="grid-two">
      <Section title="My Payroll" subtitle="Employee self-service payroll view." sensitive>
        <button className="ghost" onClick={() => refreshPayrollReporting()}>
          Refresh
        </button>
        <table>
          <thead>
            <tr>
              <th>Run</th>
              <th>Gross</th>
              <th>Deductions</th>
              <th>Net</th>
            </tr>
          </thead>
          <tbody>
            {myPayroll.map((record) => (
              <tr key={record.entry?.id || record.id}>
                <td>{record.payrollRun?.id?.slice(0, 8) || 'n/a'}</td>
                <td>{formatMinorMoney(record.entry?.gross_minor || 0)}</td>
                <td>{formatMinorMoney(record.entry?.deductions_minor || 0)}</td>
                <td>{formatMinorMoney(record.entry?.net_minor || 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section
        title="Payroll Administration"
        subtitle="Create runs, add entries, finalize."
        sensitive
      >
        <form className="stack" onSubmit={createPayrollRun}>
          <label>
            Period Start
            <input
              required
              type="date"
              value={payrollRunForm.periodStart}
              onChange={(event) =>
                setPayrollRunForm((s) => ({ ...s, periodStart: event.target.value }))
              }
            />
          </label>
          <label>
            Period End
            <input
              required
              type="date"
              value={payrollRunForm.periodEnd}
              onChange={(event) =>
                setPayrollRunForm((s) => ({ ...s, periodEnd: event.target.value }))
              }
            />
          </label>
          <label>
            Currency
            <input
              required
              value={payrollRunForm.currency}
              onChange={(event) =>
                setPayrollRunForm((s) => ({ ...s, currency: event.target.value.toUpperCase() }))
              }
            />
          </label>
          <button disabled={busy || !can('payroll:create')}>Create Payroll Run</button>
        </form>

        <label>
          Selected Run
          <select value={selectedRunId} onChange={(event) => setSelectedRunId(event.target.value)}>
            <option value="">Select run</option>
            {payrollRuns.map((run) => (
              <option key={run.id} value={run.id}>
                {run.id.slice(0, 8)} | {run.status} | {run.period_start} to {run.period_end}
              </option>
            ))}
          </select>
        </label>

        <form className="stack" onSubmit={addPayrollEntry}>
          <label>
            Membership ID
            <input
              required
              value={payrollEntryForm.membershipId}
              onChange={(event) =>
                setPayrollEntryForm((s) => ({ ...s, membershipId: event.target.value }))
              }
            />
          </label>
          <label>
            Gross
            <input
              required
              value={payrollEntryForm.gross}
              onChange={(event) =>
                setPayrollEntryForm((s) => ({ ...s, gross: event.target.value }))
              }
            />
          </label>
          <label>
            Deductions
            <input
              required
              value={payrollEntryForm.deductions}
              onChange={(event) =>
                setPayrollEntryForm((s) => ({ ...s, deductions: event.target.value }))
              }
            />
          </label>
          <label>
            Net
            <input
              required
              value={payrollEntryForm.net}
              onChange={(event) => setPayrollEntryForm((s) => ({ ...s, net: event.target.value }))}
            />
          </label>
          <button disabled={busy || !can('payroll:update') || !selectedRunId}>Add Entry</button>
        </form>

        <table>
          <thead>
            <tr>
              <th>Entry</th>
              <th>Membership</th>
              <th>Gross</th>
              <th>Net</th>
            </tr>
          </thead>
          <tbody>
            {payrollEntries.map((record) => (
              <tr key={record.entry.id}>
                <td>{record.entry.id.slice(0, 8)}</td>
                <td>{record.entry.membership_id}</td>
                <td>{formatMinorMoney(record.entry.gross_minor)}</td>
                <td>{formatMinorMoney(record.entry.net_minor)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <ul className="list">
          {payrollRuns.map((run) => (
            <li key={run.id} className="row-between">
              <span>
                {run.id.slice(0, 8)} | {run.status}
              </span>
              <button
                className="ghost"
                disabled={busy || !can('payroll:finalize') || run.status !== 'draft'}
                onClick={() => finalizePayrollRun(run.id)}
              >
                Finalize
              </button>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title="Reporting"
        subtitle="Run predefined reports with normal/sensitive separation."
        sensitive
      >
        <form className="stack" onSubmit={runReport}>
          <label>
            Report
            <select
              required
              value={reportForm.reportKey}
              onChange={(event) => setReportForm((s) => ({ ...s, reportKey: event.target.value }))}
            >
              <option value="">Select report</option>
              {reportDefinitions.map((definition) => (
                <option key={definition.key} value={definition.key}>
                  {definition.name} ({definition.sensitivity})
                </option>
              ))}
            </select>
          </label>
          <label>
            Date From
            <input
              type="date"
              value={reportForm.dateFrom}
              onChange={(event) => setReportForm((s) => ({ ...s, dateFrom: event.target.value }))}
            />
          </label>
          <label>
            Date To
            <input
              type="date"
              value={reportForm.dateTo}
              onChange={(event) => setReportForm((s) => ({ ...s, dateTo: event.target.value }))}
            />
          </label>
          <button disabled={busy || !can('reporting:run')}>Run Report</button>
        </form>

        <table>
          <thead>
            <tr>
              <th>Run</th>
              <th>Report</th>
              <th>Status</th>
              <th>Sensitivity</th>
              <th>Inspect</th>
            </tr>
          </thead>
          <tbody>
            {reportRuns.map((run) => (
              <tr key={run.id}>
                <td>{run.id.slice(0, 8)}</td>
                <td>{run.report_key}</td>
                <td>{run.status}</td>
                <td>{run.report_sensitivity}</td>
                <td>
                  <button className="ghost" onClick={() => inspectReportRun(run.id)}>
                    Open
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {currentReportRun ? (
          <div className="code-block" role="status" aria-live="polite">
            <h3>Run {currentReportRun.id.slice(0, 8)}</h3>
            <pre>
              {JSON.stringify(
                parseJson(currentReportRun.resultJson || currentReportRun.result_json),
                null,
                2
              )}
            </pre>
          </div>
        ) : (
          <p className="muted">Select a run to inspect result shape.</p>
        )}
      </Section>
    </div>
    );
  };

  const renderAudit = () => (
    <Section
      title="Audit Events"
      subtitle="Actor, delegation, action, reason, outcome, correlation-aware investigations."
    >
      <form className="row-form" onSubmit={onAuditFilter}>
        <label>
          Action
          <input
            value={auditFilter.action}
            onChange={(event) => setAuditFilter((s) => ({ ...s, action: event.target.value }))}
          />
        </label>
        <label>
          Outcome
          <select
            value={auditFilter.outcome}
            onChange={(event) => setAuditFilter((s) => ({ ...s, outcome: event.target.value }))}
          >
            <option value="">Any</option>
            <option value="success">success</option>
            <option value="failure">failure</option>
            <option value="allow">allow</option>
            <option value="deny">deny</option>
          </select>
        </label>
        <label>
          Actor Type
          <input
            value={auditFilter.actorType}
            onChange={(event) => setAuditFilter((s) => ({ ...s, actorType: event.target.value }))}
          />
        </label>
        <button disabled={busy || !can('audit:read')}>Search</button>
      </form>

      <table>
        <thead>
          <tr>
            <th>Time</th>
            <th>Actor</th>
            <th>Delegation</th>
            <th>Action</th>
            <th>Target</th>
            <th>Outcome</th>
            <th>Reason</th>
            <th title="Correlation ID ties all log entries from a single request together. Use it to trace an operation end-to-end.">Corr. ID ⓘ</th>
          </tr>
        </thead>
        <tbody>
          {auditItems.map((item) => (
            <tr key={item.id}>
              <td>{new Date(item.occurred_at).toLocaleString()}</td>
              <td>
                <span title={item.actor_id}>
                  {item.actor_type === 'service'
                    ? `service:${item.actor_id}`
                    : item.actor_display || item.actor_id || 'anonymous'}
                </span>
              </td>
              <td>
                {item.calling_service
                  ? <span title={item.delegated_actor_id || ''}>via {item.calling_service}</span>
                  : item.delegated_actor_display
                    ? <span title={item.delegated_actor_id}>{item.delegated_actor_display}</span>
                    : <span className="muted">—</span>}
              </td>
              <td>{item.action}</td>
              <td>
                <span title={item.target_id || ''}>
                  {item.target_type ? `${item.target_type}` : '—'}
                </span>
              </td>
              <td>{item.outcome}</td>
              <td>{item.reason_code}</td>
              <td>
                <span title={item.correlation_id} className="muted">
                  {item.correlation_id ? item.correlation_id.slice(0, 8) : '—'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );

  const renderHome = () => (
    <Section
      title="Tenant Security Posture"
      subtitle="UI checks are for usability only. Every write/read is enforced server-side with tenant scope."
    >
      <div className="metrics">
        <article>
          <h3>Active User</h3>
          <p>{session?.user?.displayName}</p>
          <small>{session?.user?.email}</small>
        </article>
        <article>
          <h3>Active Tenant</h3>
          <p>{session?.memberships?.find((m) => m.tenant_id === activeTenant)?.tenant_name || activeTenant || 'none'}</p>
          <small>Member: {session?.memberships?.find((m) => m.tenant_id === activeTenant)?.user_display_name || session?.user?.displayName || 'none'}</small>
        </article>
        <article>
          <h3>Permission Hints</h3>
          <p>{Object.values(permissionHints).filter(Boolean).length}</p>
          <small>of {PERMISSION_HINTS.length} checked</small>
        </article>
      </div>
      <p className="support">
        Rotate tenants from the top selector to verify state reset across admin, workflow, payroll,
        reporting, and audit screens.
      </p>
    </Section>
  );

  if (phase === 'loading') {
    return (
      <main className="loading-shell" aria-busy="true">
        <div className="loader" />
        <p>Loading secure session context...</p>
      </main>
    );
  }

  if (phase === 'unauthenticated') {
    return renderLogin();
  }

  if (!session) {
    return (
      <main className="loading-shell">
        <h1>Unexpected state</h1>
        <p>Session context is unavailable.</p>
      </main>
    );
  }

  const hasTenant = Boolean(activeTenant);
  const selectedView = NAV_ITEMS.find((item) => item.id === activeView);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <h1>Atlas Access Console</h1>
          <p>
            {session.user.displayName} | {session.user.email}
          </p>
        </div>
        <div className="top-controls">
          <label>
            Active Tenant
            <select
              value={tenantSelection}
              onChange={(event) => onSelectTenant(event.target.value)}
              aria-label="Active tenant"
            >
              <option value="">Select tenant</option>
              {session.memberships.map((membership) => (
                <option
                  key={`${membership.tenant_id}-${membership.id}`}
                  value={membership.tenant_id}
                >
                  {membership.tenant_name || membership.tenant_id} ({membership.status})
                </option>
              ))}
            </select>
          </label>
          <button className="danger" onClick={onLogout} disabled={busy}>
            Logout
          </button>
        </div>
      </header>

      {banner ? (
        <div
          className={`banner ${banner.kind}`}
          ref={bannerRef}
          tabIndex={-1}
          aria-live="assertive"
        >
          <strong>{banner.title}</strong>
          <span>{banner.message}</span>
          {banner.correlationId ? <small>Correlation: {banner.correlationId}</small> : null}
        </div>
      ) : null}

      <nav className="nav-grid" aria-label="Primary">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            className={item.id === activeView ? 'active' : ''}
            onClick={() => {
              setActiveView(item.id);
              clearBanner();
            }}
          >
            {item.label}
            {item.sensitive ? <span className="tag">sensitive</span> : null}
          </button>
        ))}
      </nav>

      {!hasTenant ? (
        <Section
          title="Tenant required"
          subtitle="Select an active tenant to unlock protected views."
        >
          <p>Tenant switching is mandatory to avoid cross-tenant confusion.</p>
        </Section>
      ) : null}

      {hasTenant ? (
        <main className="content">
          {selectedView?.id === 'home' ? renderHome() : null}
          {selectedView?.id === 'admin' ? renderAdmin() : null}
          {selectedView?.id === 'expenses' ? renderExpenses() : null}
          {selectedView?.id === 'workflow' ? renderWorkflow() : null}
          {selectedView?.id === 'payroll' ? renderPayroll() : null}
          {selectedView?.id === 'audit' ? renderAudit() : null}
          {!selectedView ? (
            <Section title="Not found" subtitle="Requested route does not exist in this build.">
              <p>Select a valid module from navigation.</p>
            </Section>
          ) : null}
        </main>
      ) : null}
    </div>
  );
}
