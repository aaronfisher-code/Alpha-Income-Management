export class ApiError extends Error {
  status: number;
  body: string;

  constructor(status: number, message: string, body = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

export class LiveZUnavailableException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LiveZUnavailableException';
  }
}

let alphaSessionToken: string | null = null;

export function setAlphaSession(token: string | null) {
  alphaSessionToken = token;
  if (token) {
    try {
      sessionStorage.setItem('alpha_session', token);
    } catch {
      // ignore storage failure in private contexts
    }
  } else {
    try {
      sessionStorage.removeItem('alpha_session');
    } catch {
      // ignore
    }
  }
}

export function getAlphaSession(): string | null {
  if (alphaSessionToken) return alphaSessionToken;
  try {
    alphaSessionToken = sessionStorage.getItem('alpha_session');
  } catch {
    alphaSessionToken = null;
  }
  return alphaSessionToken;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  rawTextBody?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  responseType?: 'json' | 'text' | 'arrayBuffer' | 'void';
  includeSession?: boolean;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<{ data: T; headers: Headers; status: number }> {
  const {
    method = 'GET',
    body,
    rawTextBody,
    headers = {},
    timeoutMs = 60_000,
    responseType = 'json',
    includeSession = false,
  } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const reqHeaders: Record<string, string> = { ...headers };
  const session = getAlphaSession();
  if ((includeSession || path.startsWith('/document-ai')) && session) {
    reqHeaders['X-Alpha-Session'] = session;
  }

  let payload: BodyInit | undefined;
  if (rawTextBody !== undefined) {
    reqHeaders['Content-Type'] = reqHeaders['Content-Type'] || 'text/plain; charset=utf-8';
    payload = rawTextBody;
  } else if (body !== undefined) {
    reqHeaders['Content-Type'] = reqHeaders['Content-Type'] || 'application/json';
    payload = JSON.stringify(body);
  }

  try {
    const res = await fetch(`/api${path}`, {
      method,
      headers: reqHeaders,
      body: payload,
      signal: controller.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let msg = text || `HTTP ${res.status} ${res.statusText}`;
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed.message === 'string' && parsed.message.trim()) {
          msg = parsed.message;
        } else if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
          msg = parsed.error;
        }
      } catch {
        // plain text error
      }
      throw new ApiError(res.status, msg, text);
    }

    if (responseType === 'void' || res.status === 204) {
      return { data: undefined as T, headers: res.headers, status: res.status };
    }
    if (responseType === 'arrayBuffer') {
      return { data: (await res.arrayBuffer()) as T, headers: res.headers, status: res.status };
    }
    if (responseType === 'text') {
      return { data: (await res.text()) as T, headers: res.headers, status: res.status };
    }

    const text = await res.text();
    if (!text.trim()) {
      return { data: null as T, headers: res.headers, status: res.status };
    }
    return { data: JSON.parse(text) as T, headers: res.headers, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

export function encodePathSegment(value: string): string {
  return encodeURIComponent(value);
}

export function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
