import type { ApiErrorBody } from './types';

/** Same-origin API base: the backend serves the UI in production, Vite proxies in dev. */
export const API_BASE = '/api/v1';

/** Error carrying the backend's `{ error: { code, message, details, request_id } }`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Field-level validation messages, if any (`[{ path, message }]`). */
  get fieldErrors(): Array<{ path: string; message: string }> {
    return Array.isArray(this.details)
      ? this.details.filter(
          (d): d is { path: string; message: string } =>
            typeof d === 'object' && d !== null && 'path' in d && 'message' in d,
        )
      : [];
  }
}

const TOKEN_KEY = 'trustdesk.session';

/**
 * The access token lives in sessionStorage (per tab, cleared when the tab closes) rather
 * than localStorage, limiting how long a token outlives the session it was issued for.
 */
let token: string | null = sessionStorage.getItem(TOKEN_KEY);
let onUnauthorized: (() => void) | null = null;

export const session = {
  get token() {
    return token;
  },
  set(value: string | null) {
    token = value;
    if (value) sessionStorage.setItem(TOKEN_KEY, value);
    else sessionStorage.removeItem(TOKEN_KEY);
  },
  /** Called when the API rejects the token (expired or revoked): the app logs out. */
  onUnauthorized(handler: (() => void) | null) {
    onUnauthorized = handler;
  },
};

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
  /** Return the raw text instead of parsing JSON (e.g. Markdown reports). */
  text?: boolean;
}

export interface ApiResponse<T> {
  data: T;
  status: number;
  headers: Headers;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const qs = params.toString();
  return `${API_BASE}${path}${qs ? `?${qs}` : ''}`;
}

export async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Cannot reach the TrustDesk API. Is the server running?',
    );
  }

  if (!response.ok) {
    let body: Partial<ApiErrorBody> = {};
    try {
      body = (await response.json()) as ApiErrorBody;
    } catch {
      // Non-JSON error (e.g. a proxy page): fall through to a generic message.
    }
    const err = body.error;
    if (response.status === 401 && token) onUnauthorized?.();
    throw new ApiError(
      response.status,
      err?.code ?? 'HTTP_ERROR',
      err?.message ?? `Request failed with status ${response.status}`,
      err?.details,
      err?.request_id ?? response.headers.get('X-Request-Id') ?? undefined,
    );
  }

  const data = (
    response.status === 204
      ? undefined
      : options.text
        ? await response.text()
        : await response.json()
  ) as T;
  return { data, status: response.status, headers: response.headers };
}

export async function get<T>(path: string, query?: RequestOptions['query']): Promise<T> {
  return (await request<T>(path, { query })).data;
}

export async function post<T>(path: string, body: unknown = {}): Promise<T> {
  return (await request<T>(path, { method: 'POST', body })).data;
}

export async function patch<T>(path: string, body: unknown): Promise<T> {
  return (await request<T>(path, { method: 'PATCH', body })).data;
}

/** Human-readable message for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const fields = error.fieldErrors.map((f) => `${f.path}: ${f.message}`);
    return fields.length > 0 ? `${error.message} (${fields.join('; ')})` : error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
