export const GATEWAY_URL = 'https://yutnoyupoxlmxrcoqfui.supabase.co/functions/v1/api';

export interface GatewayResponse<T = any> {
  data: T | null;
  error: any;
}

/**
 * Gateway is always ready; no client-side key or /api/config fetch required.
 */
export async function initSupabase(): Promise<{ client: null; configured: boolean; error?: string }> {
  return { client: null, configured: true };
}

export function getSupabase(): null {
  return null;
}

export function isSupabaseReady(): boolean {
  return true;
}

export function getProjectInfo() {
  return {
    projectId: 'yutnoyupoxlmxrcoqfui',
    url: GATEWAY_URL,
    hasKey: true,
  };
}

export const GATEWAY_TIMEOUT_MS = 15000;
export const CONNECTION_ERROR = 'CONNECTION_ERROR';
export const CONNECTION_ERROR_MESSAGE =
  'Internet is slow or the connection was lost. Please try again.';

function extractServerErrorMessage(body: any): string {
  if (!body) return '';
  if (typeof body === 'string') return body.trim();
  const errObj = body.error && typeof body.error === 'object' ? body.error : null;
  const candidates = [
    typeof body.error === 'string' ? body.error : '',
    errObj?.message,
    errObj?.error,
    errObj?.details,
    errObj?.detail,
    errObj?.hint,
    errObj?.reason,
    errObj?.msg,
    errObj?.error_description,
    body.message,
    body.details,
    body.detail,
    body.hint,
    body.reason,
    body.msg,
    body.error_description,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return '';
}

function isGatewayUnavailableStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

export function isConnectionError(err: any): boolean {
  if (!err) return false;
  if (err.code === CONNECTION_ERROR || err.isConnectionError === true) return true;
  if (err.name === 'AbortError') return true;
  const code = String(err.code || '').toUpperCase();
  if (code === 'PGRST003') return true;
  const status = Number(err.status || err.statusCode || 0);
  if (isGatewayUnavailableStatus(status)) return true;
  const msg = String(err.message || err.details || '').toLowerCase();
  if (status >= 500 && !msg.trim()) return true;
  return (
    msg.includes('connection pool') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed') ||
    msg.includes('network')
  );
}

export function isTransientSupabaseError(err: any): boolean {
  if (!err || err.name === 'AbortError') return false;
  const status = Number(err.status || err.statusCode || 0);
  if (status === 429) return true;
  return isConnectionError(err);
}

export async function runWithSupabaseRetry<T extends { error: any }>(
  operation: () => PromiseLike<T>,
  maxRetries = 2
): Promise<T> {
  const startedAt = Date.now();
  let attempt = 0;
  while (true) {
    try {
      const result = await operation();
      if (
        result?.error &&
        isTransientSupabaseError(result.error) &&
        attempt < maxRetries &&
        Date.now() - startedAt < 5000
      ) {
        attempt += 1;
        const delayMs = attempt === 1 ? 450 : 1100;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      return result;
    } catch (err: any) {
      if (
        err?.name !== 'AbortError' &&
        isTransientSupabaseError(err) &&
        attempt < maxRetries &&
        Date.now() - startedAt < 5000
      ) {
        attempt += 1;
        const delayMs = attempt === 1 ? 450 : 1100;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
}

async function postGateway<T = any>(payload: Record<string, any>): Promise<GatewayResponse<T>> {
  try {
    return await runWithSupabaseRetry<GatewayResponse<T>>(async () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), GATEWAY_TIMEOUT_MS);

      try {
        const res = await fetch(GATEWAY_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        const body = await res.json().catch(() => null);

        if (!res.ok) {
          const serverMsg = extractServerErrorMessage(body);
          const message = serverMsg || `Request failed with status ${res.status}`;
          const rawErr = {
            ...(body?.error && typeof body.error === 'object' ? body.error : {}),
            message,
            status: res.status,
            ...(body?.code && !body?.error?.code ? { code: body.code } : {}),
            ...(body?.details && !body?.error?.details ? { details: body.details } : {}),
            ...(body?.hint && !body?.error?.hint ? { hint: body.hint } : {}),
          };
          const hasRealServerMessage =
            Boolean(serverMsg) &&
            !isGatewayUnavailableStatus(res.status) &&
            !String(rawErr.code || '').toUpperCase().includes('PGRST003');
          if (!hasRealServerMessage && (res.status >= 500 || isConnectionError(rawErr))) {
            return {
              data: null,
              error: {
                ...rawErr,
                code: CONNECTION_ERROR,
                isConnectionError: true,
                message: CONNECTION_ERROR_MESSAGE,
              },
            };
          }
          return {
            data: null,
            error: rawErr,
          };
        }

        if (body && typeof body === 'object' && ('data' in body || 'error' in body)) {
          const err = body.error ?? null;
          if (err && isConnectionError(err)) {
            return {
              data: null,
              error: {
                ...(typeof err === 'object' ? err : {}),
                code: CONNECTION_ERROR,
                isConnectionError: true,
                message: CONNECTION_ERROR_MESSAGE,
              },
            };
          }
          return {
            data: body.data ?? null,
            error: err,
          };
        }

        return {
          data: body ?? null,
          error: null,
        };
      } finally {
        clearTimeout(timeoutId);
      }
    });
  } catch (err: any) {
    return {
      data: null,
      error: {
        code: CONNECTION_ERROR,
        isConnectionError: true,
        name: err?.name,
        message: CONNECTION_ERROR_MESSAGE,
      },
    };
  }
}

export async function gatewayRpc<T = any>(
  name: string,
  args: Record<string, any> = {}
): Promise<GatewayResponse<T>> {
  return postGateway<T>({
    action: 'rpc',
    name,
    args,
  });
}

export async function gatewayGetSchoolSettings<T = any>(
  schoolId: string
): Promise<GatewayResponse<T>> {
  return postGateway<T>({
    action: 'get_school_settings',
    args: { school_id: schoolId },
  });
}

export async function gatewayAction<T = any>(
  action: string,
  args: Record<string, any> = {}
): Promise<GatewayResponse<T>> {
  return postGateway<T>({
    action,
    args,
  });
}

export async function gatewayCreateChatMediaUploadUrl<T = any>(
  args: Record<string, any>
): Promise<GatewayResponse<T>> {
  return gatewayAction<T>('create_chat_media_upload_url', args);
}

export async function gatewayCreateChatMediaReadUrl<T = any>(
  args: Record<string, any>
): Promise<GatewayResponse<T>> {
  return gatewayAction<T>('create_chat_media_read_url', args);
}
