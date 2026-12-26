import type { ApiErrorBody, ErrorCode } from '@/types';

/**
 * The single place the frontend talks to the network.
 *
 * Everything above this (services → hooks → components) deals in typed data and
 * `ApiError`, never in `fetch`, status codes, or response parsing. Swapping the
 * backend — to Supabase, or to a different host — is a change to this file and
 * the service layer only.
 */

/** Normalised error carrying the backend's stable code (spec §7.3). */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, status: number, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  /** True when retrying the same request could plausibly succeed. */
  get isRetryable(): boolean {
    return (
      this.code === 'RATE_LIMITED' ||
      this.code === 'NO_PROVIDER_AVAILABLE' ||
      this.code === 'OLLAMA_UNAVAILABLE' ||
      this.code === 'OPENROUTER_UNAVAILABLE' ||
      this.code === 'NETWORK_ERROR'
    );
  }

  get isAuthError(): boolean {
    return this.code === 'AUTH_REQUIRED' || this.status === 401;
  }
}

type Listener = () => void;
const authListeners = new Set<Listener>();

/**
 * A 401 can surface from any request once a session expires. Rather than every
 * caller handling it, the client broadcasts it and the auth provider reacts by
 * clearing the session — so an expired session logs the user out wherever they
 * happen to be in the app.
 */
export function onUnauthorized(listener: Listener): () => void {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

function notifyUnauthorized(): void {
  authListeners.forEach((l) => l());
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === 'object' &&
    value !== null &&
    'error' in value &&
    typeof (value as ApiErrorBody).error?.code === 'string'
  );
}

async function toApiError(response: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Non-JSON error body (proxy error page, empty 502, …) — fall through.
  }

  if (isApiErrorBody(body)) {
    const { code, message, ...details } = body.error;
    return new ApiError(code, message, response.status, details);
  }

  const fallback: Record<number, [ErrorCode, string]> = {
    401: ['AUTH_REQUIRED', 'You need to sign in to continue.'],
    403: ['FORBIDDEN', 'You do not have access to this resource.'],
    404: ['DOCUMENT_NOT_FOUND', 'Not found.'],
    429: ['RATE_LIMITED', 'Too many requests. Wait a moment and try again.'],
  };
  const [code, message] = fallback[response.status] ?? [
    'REQUEST_FAILED',
    `Request failed (${response.status}).`,
  ];
  return new ApiError(code, message, response.status);
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  /** Set false to skip the global 401 broadcast (used by the session probe). */
  notifyOnUnauthorized?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, notifyOnUnauthorized = true, headers, ...rest } = options;

  const init: RequestInit = {
    ...rest,
    // Session cookie is httpOnly, so it must ride along on every request.
    credentials: 'include',
    headers: {
      ...(body !== undefined && !(body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...headers,
    },
  };

  if (body !== undefined) {
    init.body = body instanceof FormData ? body : JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (cause) {
    // fetch only rejects on network failure; HTTP errors resolve normally.
    throw new ApiError(
      'NETWORK_ERROR',
      'Could not reach the server. Check that it is running and try again.',
      0,
      { cause: String(cause) },
    );
  }

  if (!response.ok) {
    const error = await toApiError(response);
    if (error.isAuthError && notifyOnUnauthorized) notifyUnauthorized();
    throw error;
  }

  if (response.status === 204) return undefined as T;

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return (await response.text()) as T;
  }
  return (await response.json()) as T;
}

function withQuery(path: string, params?: Record<string, unknown>): string {
  if (!params) return path;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

export const apiClient = {
  get: <T>(path: string, params?: Record<string, unknown>, options?: RequestOptions) =>
    request<T>(withQuery(path, params), { ...options, method: 'GET' }),

  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'POST', body }),

  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'PUT', body }),

  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'PATCH', body }),

  delete: <T>(path: string, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'DELETE' }),

  /** Absolute URL for links and iframes that the browser fetches itself. */
  url: (path: string, params?: Record<string, unknown>) => withQuery(path, params),
};

/** Human-readable message for any thrown value. */
export function errorMessage(error: unknown, fallback = 'Something went wrong.'): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

export function errorCode(error: unknown): ErrorCode | null {
  return error instanceof ApiError ? error.code : null;
}
