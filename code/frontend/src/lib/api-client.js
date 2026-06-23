export class ApiError extends Error {
  constructor(message, { status = 500, reason = null, correlationId = null, details = null } = {}) {
    super(message || 'Request failed');
    this.name = 'ApiError';
    this.status = status;
    this.reason = reason;
    this.correlationId = correlationId;
    this.details = details;
  }
}

const makeCorrelationId = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ui-${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

const parseResponseBody = async (response) => {
  const text = await response.text();
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch (_error) {
    return null;
  }
};

export const createApiClient = ({ getBaseUrl, getCsrfToken }) => {
  const request = async (method, path, { body, signal } = {}) => {
    const correlationId = makeCorrelationId();
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Correlation-ID': correlationId,
    };

    const csrfToken = getCsrfToken();
    if (csrfToken && method !== 'GET') {
      headers['x-csrf-token'] = csrfToken;
    }

    const response = await fetch(`${getBaseUrl()}${path}`, {
      method,
      credentials: 'include',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });

    const data = await parseResponseBody(response);
    const serverCorrelationId =
      response.headers.get('x-correlation-id') || data?.correlationId || correlationId;

    if (!response.ok) {
      throw new ApiError(data?.error || 'Request failed', {
        status: response.status,
        reason: data?.reason || null,
        correlationId: serverCorrelationId,
        details: data?.details || null,
      });
    }

    return {
      data,
      correlationId: serverCorrelationId,
    };
  };

  return {
    get: (path, options = {}) => request('GET', path, options),
    post: (path, body, options = {}) => request('POST', path, { ...options, body }),
    patch: (path, body, options = {}) => request('PATCH', path, { ...options, body }),
  };
};
