import type { WorkspaceStreamMessage } from './types';

const API_BASE = ((import.meta.env?.VITE_API_BASE as string | undefined) || '/api/v1').replace(/\/+$/, '');

export function getApiBaseUrl(): string {
  return API_BASE;
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE}${normalizedPath}`;
}

let accessTokenMemory: string | null = null;
let refreshTokenMemory: string | null = null;
let activeWorkspaceIdMemory: string | null = null;

export function setAuthTokens(accessToken: string | null, refreshToken?: string | null) {
  accessTokenMemory = accessToken;
  if (refreshToken !== undefined) {
    refreshTokenMemory = refreshToken;
  }
}

export function getAccessToken() {
  return accessTokenMemory;
}

export function setActiveWorkspaceId(workspaceId: string | null) {
  activeWorkspaceIdMemory = workspaceId;
}

export function getActiveWorkspaceId() {
  return activeWorkspaceIdMemory;
}

export class ApiError extends Error {
  status: number;
  code: string;
  data?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

async function tryRefreshSession(): Promise<boolean> {
  try {
    const res = await fetch(apiUrl('/auth/refresh'), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'Zenvoket',
      },
      body: JSON.stringify(refreshTokenMemory ? { refreshToken: refreshTokenMemory } : {}),
    });
    if (!res.ok) {
      accessTokenMemory = null;
      refreshTokenMemory = null;
      return false;
    }
    const data = await res.json();
    accessTokenMemory = data.accessToken;
    if (data.refreshToken) refreshTokenMemory = data.refreshToken;
    return true;
  } catch {
    return false;
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    workspaceId?: string;
    skipRefresh?: boolean;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'Zenvoket',
    ...(options.headers || {}),
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (accessTokenMemory) {
    headers['Authorization'] = `Bearer ${accessTokenMemory}`;
  }
  const wsId = options.workspaceId || activeWorkspaceIdMemory;
  if (wsId) {
    headers['X-Workspace-Id'] = wsId;
  }

  const doFetch = () =>
    fetch(apiUrl(path), {
      method: options.method || 'GET',
      credentials: 'include',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

  let res = await doFetch();
  if (
    res.status === 401 &&
    !options.skipRefresh &&
    path !== '/auth/login' &&
    path !== '/auth/register' &&
    path !== '/auth/verify-otp' &&
    path !== '/auth/resend-otp' &&
    !path.startsWith('/auth/oauth/')
  ) {
    const refreshed = await tryRefreshSession();
    if (refreshed && accessTokenMemory) {
      headers['Authorization'] = `Bearer ${accessTokenMemory}`;
      res = await doFetch();
    }
  }

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { message: text };
    }
  }

  if (!res.ok) {
    const msg =
      typeof parsed.message === 'string'
        ? parsed.message
        : typeof parsed.error === 'string'
          ? parsed.error
          : `Request failed (${res.status})`;
    const code = typeof parsed.error === 'string' ? parsed.error : 'RequestError';
    throw new ApiError(res.status, code, msg, parsed);
  }

  return parsed as T;
}

export async function restoreSessionOnBoot(): Promise<boolean> {
  return tryRefreshSession();
}

export function subscribeWorkspaceStream(params: {
  workspaceId: string;
  onMessage: (message: WorkspaceStreamMessage) => void;
  onStatusChange?: (status: 'connecting' | 'connected' | 'disconnected') => void;
}): () => void {
  let closed = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let controller: AbortController | null = null;

  const connect = async () => {
    if (closed) return;
    params.onStatusChange?.('connecting');
    controller = new AbortController();

    try {
      const headers: Record<string, string> = {
        Accept: 'text/event-stream',
        'X-Requested-With': 'Zenvoket',
        'X-Workspace-Id': params.workspaceId,
      };
      if (accessTokenMemory) {
        headers['Authorization'] = `Bearer ${accessTokenMemory}`;
      }

      let res = await fetch(apiUrl('/events/stream'), {
        method: 'GET',
        credentials: 'include',
        headers,
        signal: controller.signal,
      });

      if (res.status === 401 && !closed) {
        const refreshed = await tryRefreshSession();
        if (refreshed && accessTokenMemory) {
          headers['Authorization'] = `Bearer ${accessTokenMemory}`;
          res = await fetch(apiUrl('/events/stream'), {
            method: 'GET',
            credentials: 'include',
            headers,
            signal: controller.signal,
          });
        }
      }

      if (!res.ok || !res.body) {
        throw new Error(`Stream error (${res.status})`);
      }

      params.onStatusChange?.('connected');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!closed) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundaryIdx = buffer.indexOf('\n\n');
        while (boundaryIdx !== -1) {
          const frame = buffer.slice(0, boundaryIdx);
          buffer = buffer.slice(boundaryIdx + 2);
          boundaryIdx = buffer.indexOf('\n\n');

          let eventName = 'message';
          const dataLines: string[] = [];
          for (const rawLine of frame.split('\n')) {
            const line = rawLine.replace(/\r$/, '');
            if (!line || line.startsWith(':')) continue;
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }

          if (dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
              const normalized = (
                parsed.kind
                  ? parsed
                  : { ...parsed, kind: eventName }
              ) as WorkspaceStreamMessage;
              params.onMessage(normalized);
            } catch {
              // ignore malformed SSE frame
            }
          }
        }
      }
    } catch {
      if (closed) return;
    }

    if (!closed) {
      params.onStatusChange?.('disconnected');
      reconnectTimer = setTimeout(() => {
        void connect();
      }, 3000);
    }
  };

  void connect();

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    controller?.abort();
  };
}
