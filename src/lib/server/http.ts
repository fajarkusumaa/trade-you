import "server-only";
import { getCredentials, type OandaCredentials } from "./credentials";
import { BrokerError } from "./errors";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

export function json<T>(body: T, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function jsonError(error: string, status: number, extra: Record<string, unknown> = {}): Response {
  return Response.json({ error, ...extra }, { status, headers: NO_STORE });
}

/** Returns credentials or a 400 "Not configured" response. */
export async function requireCredentials(): Promise<OandaCredentials | Response> {
  const creds = await getCredentials();
  return creds ?? jsonError("Not configured", 400);
}

/** Maps thrown errors to `{ error }` responses. `okFalse` adds `ok: false` for union-typed results. */
export function errorResponse(e: unknown, okFalse = false): Response {
  const extra = okFalse ? { ok: false } : {};
  if (e instanceof BrokerError) {
    const status = [400, 401, 403, 404, 501, 503].includes(e.status) ? e.status : 502;
    return jsonError(e.message, status, extra);
  }
  console.error("[api] unexpected error:", e instanceof Error ? e.message : "unknown");
  return jsonError("Unexpected server error", 500, extra);
}
