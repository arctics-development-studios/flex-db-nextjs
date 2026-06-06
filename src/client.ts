/**
 * # Next.js Client Factory
 *
 * Enhanced {@link FlexDBClient} factory for Next.js applications.
 *
 * {@link createFlexDBClient} reads `FLEXDB_API_KEY` and `FLEXDB_URL` from
 * `process.env` when the corresponding options are omitted, making it trivial
 * to configure FlexDB through `.env.local` without repeating credentials in
 * every file.
 *
 * {@link getFlexDBClient} returns a module-level singleton — the recommended
 * pattern for server-side FlexDB access in Next.js, where module state persists
 * across requests within the same process.
 *
 * ```ts
 * // lib/db.ts — create once, import everywhere
 * import { createFlexDBClient } from "@arctics/flex-db-nextjs";
 *
 * export const db = createFlexDBClient();
 * //   reads FLEXDB_API_KEY and FLEXDB_URL from process.env automatically
 * ```
 *
 * @module
 */

import { createClient } from "@arctics/flex-db-react";
import type { FlexDBClient, FlexDBClientOptions } from "@arctics/flex-db-react";

// ── Types ──────────────────────────────────────────────────────────────────

/**
 * Options for {@link createFlexDBClient}.
 *
 * All fields are optional. When `apiKey` or `baseUrl` are omitted they are
 * read from `process.env.FLEXDB_API_KEY` and `process.env.FLEXDB_URL`
 * respectively. Every other field behaves exactly like {@link FlexDBClientOptions}.
 */
export interface FlexDBNextClientOptions
  extends Omit<FlexDBClientOptions, "apiKey" | "baseUrl"> {
  /**
   * RS256 JWT API key for this database.
   * Defaults to `process.env.FLEXDB_API_KEY` when omitted.
   */
  apiKey?: string;
  /**
   * Base URL of your FlexDB service instance.
   * Defaults to `process.env.FLEXDB_URL` when omitted.
   */
  baseUrl?: string;
}

// ── createFlexDBClient ─────────────────────────────────────────────────────

/**
 * Creates a {@link FlexDBClient} configured for Next.js.
 *
 * Behaves identically to `createClient` from `@arctics/flex-db-react` with one
 * addition: `apiKey` and `baseUrl` fall back to `process.env.FLEXDB_API_KEY`
 * and `process.env.FLEXDB_URL` when not supplied, so your `.env.local` is
 * the single source of truth.
 *
 * **Singleton pattern (recommended):** call this once at module scope in
 * `lib/db.ts` and re-export the result. Module-level state in Next.js persists
 * across requests within a process, which maximises TCP keep-alive reuse.
 *
 * **Per-request clients:** when you need a client scoped to a user's JWT (e.g.
 * extracted from cookies or an `Authorization` header), call
 * `createFlexDBClient({ apiKey: token })` inside the Server Action or Route
 * Handler that handles that request. Do **not** use the singleton
 * ({@link getFlexDBClient}) for per-user tokens.
 *
 * @param options - Configuration options. `apiKey` and `baseUrl` fall back to
 *   `process.env.FLEXDB_API_KEY` / `process.env.FLEXDB_URL` when omitted.
 * @returns A fully-configured {@link FlexDBClient}.
 * @throws `Error` when neither the option nor the environment variable is set
 *   for `apiKey` or `baseUrl`.
 *
 * @example Environment-variable config (recommended for the server singleton)
 * ```ts
 * // .env.local
 * // FLEXDB_API_KEY=eyJhbGci...
 * // FLEXDB_URL=https://eu.flex.arctics.dev
 *
 * // lib/db.ts
 * import { createFlexDBClient } from "@arctics/flex-db-nextjs";
 * export const db = createFlexDBClient();
 * ```
 *
 * @example Explicit options (useful when overriding the default namespace)
 * ```ts
 * export const usersDb = createFlexDBClient({ namespace: "users" });
 * ```
 *
 * @example Per-request client with a user-scoped JWT
 * ```ts
 * // app/actions/posts.ts
 * "use server";
 * import { cookies } from "next/headers";
 * import { createFlexDBClient, getTokenFromCookies } from "@arctics/flex-db-nextjs";
 *
 * export async function getUserPosts() {
 *   const token = getTokenFromCookies(await cookies());
 *   if (!token) throw new Error("Unauthorized");
 *   const db = createFlexDBClient({ apiKey: token });
 *   return db.list({ namespace: "posts", hydrate: true });
 * }
 * ```
 */
export function createFlexDBClient(
  options: FlexDBNextClientOptions = {},
): FlexDBClient {
  const apiKey =
    options.apiKey ??
    (typeof process !== "undefined"
      ? process.env.FLEXDB_API_KEY
      : undefined);

  const baseUrl =
    options.baseUrl ??
    (typeof process !== "undefined"
      ? process.env.FLEXDB_URL
      : undefined);

  if (!apiKey) {
    throw new Error(
      "[FlexDB] apiKey is required. " +
        "Pass it via options.apiKey or set the FLEXDB_API_KEY environment variable.",
    );
  }
  if (!baseUrl) {
    throw new Error(
      "[FlexDB] baseUrl is required. " +
        "Pass it via options.baseUrl or set the FLEXDB_URL environment variable.",
    );
  }

  return createClient({ ...options, apiKey, baseUrl });
}

// ── getFlexDBClient ────────────────────────────────────────────────────────

let _singleton: FlexDBClient | undefined;

/**
 * Returns the module-level {@link FlexDBClient} singleton.
 *
 * The instance is created lazily on the first call using
 * `process.env.FLEXDB_API_KEY` and `process.env.FLEXDB_URL`. Subsequent calls
 * return the same instance — no matter how many Server Components, Route
 * Handlers, or Server Actions import it.
 *
 * This is the **simplest** pattern for server-side FlexDB access:
 * ```ts
 * // Any server file — no lib/db.ts needed
 * import { getFlexDBClient } from "@arctics/flex-db-nextjs";
 *
 * const data = await getFlexDBClient().get("key", { namespace: "posts" });
 * ```
 *
 * **When NOT to use this:** per-request or per-user clients that carry a
 * user-specific JWT token. Call {@link createFlexDBClient} directly for those.
 *
 * @returns The shared {@link FlexDBClient} instance.
 */
export function getFlexDBClient(): FlexDBClient {
  if (!_singleton) {
    _singleton = createFlexDBClient();
  }
  return _singleton;
}
