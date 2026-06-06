/**
 * # Request Header and Cookie Utilities
 *
 * Helpers for extracting FlexDB bearer tokens from Next.js App Router
 * primitives — the `headers()` and `cookies()` stores from `next/headers`,
 * and the `Request.headers` object available in Route Handlers and Middleware.
 *
 * All helpers are framework-agnostic: they accept any object that satisfies
 * the minimal {@link HeadersLike} or {@link CookiesLike} interface, so they
 * work equally well with:
 * - `Request.headers` (Route Handlers, Next.js Middleware, Fetch API)
 * - `await headers()` from `next/headers` (Server Components, Server Actions)
 * - `await cookies()` from `next/headers` (Server Components, Server Actions)
 * - Plain objects for testing
 *
 * @module
 */

// ── HeadersLike ────────────────────────────────────────────────────────────

/**
 * A minimal interface compatible with any `Headers`-like object.
 *
 * Satisfied by:
 * - `Headers` (Web API — `Request.headers`, `new Headers()`)
 * - `ReadonlyHeaders` returned by `await headers()` from `next/headers`
 * - Any object with a `get(name: string): string | null` method
 */
export interface HeadersLike {
  /**
   * Returns the value of the header with the given name, or `null` if absent.
   * Header names are case-insensitive per the HTTP spec.
   */
  get(name: string): string | null;
}

// ── CookiesLike ────────────────────────────────────────────────────────────

/**
 * A minimal interface compatible with any cookie-store-like object.
 *
 * Satisfied by:
 * - `ReadonlyRequestCookies` returned by `await cookies()` from `next/headers`
 * - `RequestCookies` / `ResponseCookies` from `next/dist/server/cookies`
 * - `NextRequest.cookies` in Next.js Middleware
 * - Any object with a `get(name: string): { value: string } | undefined` method
 */
export interface CookiesLike {
  /**
   * Returns the cookie with the given name, or `undefined` if absent.
   */
  get(name: string): { value: string } | undefined;
}

// ── getTokenFromHeaders ────────────────────────────────────────────────────

/**
 * Extracts a FlexDB JWT from an HTTP `Authorization: Bearer <token>` header.
 *
 * Accepts any {@link HeadersLike} object — the standard Web API `Headers`,
 * the `ReadonlyHeaders` from `await headers()`, or any Route Handler's
 * `Request.headers`.
 *
 * Header name matching is case-insensitive: both `Authorization` and
 * `authorization` are checked.
 *
 * @param headers - Any {@link HeadersLike}-compatible object.
 * @returns The raw JWT string (everything after `"Bearer "`), or `null` when
 *   the header is absent or does not start with `"Bearer "`.
 *
 * @example Route Handler — per-request client
 * ```ts
 * // app/api/posts/route.ts
 * import { getTokenFromHeaders, createFlexDBClient } from "@arctics/flex-db-nextjs";
 * import { FlexDBError } from "@arctics/flex-db-nextjs";
 *
 * export async function GET(req: Request) {
 *   const token = getTokenFromHeaders(req.headers);
 *   if (!token) {
 *     return Response.json({ error: "Unauthorized" }, { status: 401 });
 *   }
 *
 *   const db = createFlexDBClient({ apiKey: token });
 *   try {
 *     const { items } = await db.list({ namespace: "posts", hydrate: true });
 *     return Response.json({ items });
 *   } catch (err) {
 *     if (err instanceof FlexDBError && err.code === "ERR_PERMISSION_DENIED") {
 *       return Response.json({ error: "Forbidden" }, { status: 403 });
 *     }
 *     throw err;
 *   }
 * }
 * ```
 *
 * @example Server Component — per-request client from `next/headers`
 * ```ts
 * // app/profile/page.tsx
 * import { headers } from "next/headers";
 * import { getTokenFromHeaders, createFlexDBClient } from "@arctics/flex-db-nextjs";
 * import { redirect } from "next/navigation";
 *
 * export default async function ProfilePage() {
 *   const token = getTokenFromHeaders(await headers());
 *   if (!token) redirect("/login");
 *
 *   const db = createFlexDBClient({ apiKey: token });
 *   const { data } = await db.get("profile", { namespace: "users" });
 *   return <pre>{JSON.stringify(data, null, 2)}</pre>;
 * }
 * ```
 *
 * @example Middleware — reading the token from `NextRequest`
 * ```ts
 * // middleware.ts
 * import { NextRequest, NextResponse } from "next/server";
 * import { getTokenFromHeaders } from "@arctics/flex-db-nextjs";
 *
 * export function middleware(req: NextRequest) {
 *   const token = getTokenFromHeaders(req.headers);
 *   if (!token) return NextResponse.redirect(new URL("/login", req.url));
 *   return NextResponse.next();
 * }
 * ```
 */
export function getTokenFromHeaders(headers: HeadersLike): string | null {
  // Try both capitalised and lower-case forms; HTTP/2 sends lowercase.
  const auth =
    headers.get("Authorization") ?? headers.get("authorization");

  if (!auth || !auth.startsWith("Bearer ")) return null;
  return auth.slice(7);
}

// ── getTokenFromCookies ────────────────────────────────────────────────────

/**
 * Extracts a FlexDB JWT stored in an HTTP cookie.
 *
 * Accepts any {@link CookiesLike} object — the `ReadonlyRequestCookies`
 * from `await cookies()`, `NextRequest.cookies` in Middleware, or any object
 * with a compatible `get` method.
 *
 * @param cookieStore - Any {@link CookiesLike}-compatible object.
 * @param cookieName  - Name of the cookie that holds the token.
 *   @default `"flexdb_token"`
 * @returns The raw JWT string stored in the cookie, or `null` when the cookie
 *   is absent or has an empty value.
 *
 * @example Server Component — per-request client from cookies
 * ```ts
 * // app/dashboard/page.tsx
 * import { cookies } from "next/headers";
 * import { getTokenFromCookies, createFlexDBClient } from "@arctics/flex-db-nextjs";
 * import { redirect } from "next/navigation";
 *
 * export default async function DashboardPage() {
 *   const token = getTokenFromCookies(await cookies());
 *   if (!token) redirect("/login");
 *
 *   const db = createFlexDBClient({ apiKey: token });
 *   const { data } = await db.get("dashboard", { namespace: "configs" });
 *   return <Dashboard config={data} />;
 * }
 * ```
 *
 * @example Server Action — per-user mutation
 * ```ts
 * // app/actions/notes.ts
 * "use server";
 * import { cookies } from "next/headers";
 * import { getTokenFromCookies, createFlexDBClient } from "@arctics/flex-db-nextjs";
 *
 * export async function saveNote(id: string, content: string) {
 *   const token = getTokenFromCookies(await cookies(), "user_token");
 *   if (!token) throw new Error("Unauthorized");
 *
 *   const db = createFlexDBClient({ apiKey: token });
 *   await db.set(id, { content }, { namespace: "notes" });
 * }
 * ```
 *
 * @example Custom cookie name
 * ```ts
 * const token = getTokenFromCookies(await cookies(), "my_app_jwt");
 * ```
 */
export function getTokenFromCookies(
  cookieStore: CookiesLike,
  cookieName = "flexdb_token",
): string | null {
  const cookie = cookieStore.get(cookieName);
  if (!cookie || !cookie.value) return null;
  return cookie.value;
}
