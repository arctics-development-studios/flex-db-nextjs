/**
 * # @arctics/flex-db-nextjs
 *
 * Next.js integration layer for
 * {@link https://jsr.io/@arctics/flex-db-react | @arctics/flex-db-react} (FlexDB v2.6).
 *
 * Extends the React SDK with patterns idiomatic to the **Next.js App Router**:
 * environment-variable auto-configuration, `unstable_cache` wrapping with
 * FlexDB-namespaced tags, tagged revalidation helpers for Server Actions, and
 * bearer-token extraction from `next/headers` primitives.
 *
 * Everything exported from `@arctics/flex-db-react` is re-exported here — a
 * single import covers the full API surface.
 *
 * ## What this package adds
 *
 * | Export | Description |
 * |---|---|
 * | {@link createFlexDBClient} | Client factory that reads `FLEXDB_API_KEY` / `FLEXDB_URL` from `process.env` |
 * | {@link getFlexDBClient} | Module-level singleton — one shared client for the entire Next.js process |
 * | {@link createCacheHelpers} | Factory for `unstable_cache` wrapping and tag-based revalidation |
 * | {@link createDedupHelpers} | Factory for `React.cache()` per-render-tree request deduplication |
 * | {@link createAfterHelpers} | Factory for non-blocking post-response cache invalidation via `after()` |
 * | {@link nsTag} | Generates the cache tag `"flexdb:ns:{ns}"` for a namespace |
 * | {@link keyTag} | Generates the cache tag `"flexdb:key:{ns}:{key}"` for a specific object |
 * | {@link generateFlexStaticParams} | Enumerates FlexDB namespace keys for `generateStaticParams` |
 * | {@link getTokenFromHeaders} | Extracts a bearer token from any `Headers`-compatible object |
 * | {@link getTokenFromCookies} | Extracts a JWT from a cookie store (`next/headers` `cookies()`, `NextRequest.cookies`) |
 *
 * ## Installation
 *
 * ```bash
 * # npm
 * npx jsr add @arctics/flex-db-nextjs
 *
 * # pnpm
 * pnpm dlx jsr add @arctics/flex-db-nextjs
 *
 * # yarn
 * yarn dlx jsr add @arctics/flex-db-nextjs
 *
 * # Bun
 * bunx jsr add @arctics/flex-db-nextjs
 *
 * # Deno
 * deno add jsr:@arctics/flex-db-nextjs
 * ```
 *
 * ## Requirements
 *
 * - **Next.js 14+** with the App Router
 * - **Node.js 18+**
 *
 * ## Environment variables
 *
 * Set these in `.env.local`:
 *
 * ```bash
 * FLEXDB_API_KEY=eyJhbGci...   # RS256 JWT from your FlexDB dashboard
 * FLEXDB_URL=https://eu.flex.arctics.dev
 * ```
 *
 * `FLEXDB_API_KEY` is a server-only secret. Do **not** prefix it with
 * `NEXT_PUBLIC_` — doing so would expose it to the browser.
 *
 * ## Recommended setup — `lib/db.ts`
 *
 * ```ts
 * // lib/db.ts
 * import {
 *   createFlexDBClient,
 *   createCacheHelpers,
 *   createDedupHelpers,
 *   createAfterHelpers,
 * } from "@arctics/flex-db-nextjs";
 * import { unstable_cache, revalidateTag } from "next/cache";
 * import { cache } from "react";
 * import { after } from "next/server";
 *
 * export const db           = createFlexDBClient();
 * export const cacheHelpers = createCacheHelpers({ unstable_cache, revalidateTag });
 * export const dedup        = createDedupHelpers({ cache });
 * export const bg           = createAfterHelpers({ after, revalidateTag });
 * ```
 *
 * ## Server Components — cached reads
 *
 * Define cached fetchers at **module scope** (outside any component):
 *
 * ```ts
 * // app/users/_data.ts
 * import { db, cache } from "@/lib/db";
 *
 * // Revalidate every 60 s; also revalidate when cache.revalidateNs("users") is called
 * export const listUsers = cache.wrap(
 *   () => db.list({ namespace: "users", hydrate: true }),
 *   ["flexdb", "users", "list"],
 *   { ns: "users", revalidate: 60 },
 * );
 *
 * // Revalidate after 5 min or when cache.revalidateKey("users", id) is called
 * export const getUser = cache.wrap(
 *   (id: string) => db.get(id, { namespace: "users" }),
 *   ["flexdb", "users", "get"],
 *   { ns: "users", revalidate: 300 },
 * );
 * ```
 *
 * ```ts
 * // app/users/page.tsx
 * import { listUsers } from "./_data";
 *
 * export default async function UsersPage() {
 *   const { items } = await listUsers();
 *   return (
 *     <ul>
 *       {items.map(({ key, data }) => (
 *         <li key={key}>{data.name}</li>
 *       ))}
 *     </ul>
 *   );
 * }
 * ```
 *
 * ## Server Actions — mutations with revalidation
 *
 * ```ts
 * // app/actions/users.ts
 * "use server";
 * import { db, cache } from "@/lib/db";
 * import { revalidatePath } from "next/cache";
 *
 * export async function createUser(data: User) {
 *   const { key } = await db.create(data, { namespace: "users" });
 *   cache.revalidateNs("users");       // invalidate list / search
 *   revalidatePath("/users");          // optionally revalidate a page route
 *   return key;
 * }
 *
 * export async function updateUser(id: string, data: User) {
 *   await db.set(id, data, { namespace: "users" });
 *   cache.revalidateKey("users", id);  // invalidate this specific user
 *   cache.revalidateNs("users");       // invalidate namespace-wide results
 * }
 *
 * export async function deleteUser(id: string) {
 *   await db.delete(id, { namespace: "users" });
 *   cache.revalidateKey("users", id);
 *   cache.revalidateNs("users");
 * }
 * ```
 *
 * ## Route Handlers — per-request auth
 *
 * ```ts
 * // app/api/posts/route.ts
 * import {
 *   getTokenFromHeaders,
 *   createFlexDBClient,
 *   FlexDBError,
 * } from "@arctics/flex-db-nextjs";
 *
 * export async function GET(req: Request) {
 *   const token = getTokenFromHeaders(req.headers);
 *   if (!token) return Response.json({ error: "Unauthorized" }, { status: 401 });
 *
 *   const db = createFlexDBClient({ apiKey: token });
 *   try {
 *     const { items } = await db.list({ namespace: "posts", hydrate: true });
 *     return Response.json({ items });
 *   } catch (err) {
 *     if (err instanceof FlexDBError) {
 *       return Response.json({ error: err.code }, { status: err.status });
 *     }
 *     throw err;
 *   }
 * }
 * ```
 *
 * ## Cookie-based per-request auth
 *
 * ```ts
 * // app/actions/notes.ts
 * "use server";
 * import { cookies } from "next/headers";
 * import { getTokenFromCookies, createFlexDBClient } from "@arctics/flex-db-nextjs";
 *
 * export async function getUserNotes() {
 *   const token = getTokenFromCookies(await cookies());
 *   if (!token) throw new Error("Unauthorized");
 *   const db = createFlexDBClient({ apiKey: token });
 *   return db.list({ namespace: "notes", hydrate: true });
 * }
 * ```
 *
 * ## Request deduplication — `React.cache()`
 *
 * When multiple Server Components in the same render tree fetch the same key,
 * wrap the fetcher with `dedup.withDedup()` to collapse N HTTP requests into one:
 *
 * ```ts
 * // lib/users.ts — module scope
 * import { db, cacheHelpers, dedup } from "@/lib/db";
 *
 * // Layer 1: persistent cache (survives across requests)
 * const cachedGetUser = cacheHelpers.wrap(
 *   (id: string) => db.get(id, { namespace: "users" }),
 *   ["flexdb", "users", "get"],
 *   { ns: "users", revalidate: 300 },
 * );
 *
 * // Layer 2: per-render dedup (collapses duplicate calls in one render tree)
 * export const getUser = dedup.withDedup(cachedGetUser);
 * ```
 *
 * ## Non-blocking invalidation — `after()`
 *
 * Use `bg.afterRevalidate*` when cache invalidation should not add latency to
 * the user-facing response:
 *
 * ```ts
 * // app/actions/posts.ts
 * "use server";
 * import { db, bg } from "@/lib/db";
 *
 * export async function createPost(data: Post) {
 *   const { key } = await db.create(data, { namespace: "posts" });
 *   bg.afterRevalidateNs("posts"); // fires after the response is sent
 *   return key;
 * }
 * ```
 *
 * ## Static generation — `generateStaticParams`
 *
 * ```ts
 * // app/posts/[slug]/page.tsx
 * import { generateFlexStaticParams } from "@arctics/flex-db-nextjs";
 * import { db } from "@/lib/db";
 *
 * export const generateStaticParams = () =>
 *   generateFlexStaticParams(db, { namespace: "posts", paramName: "slug" });
 *
 * export default async function PostPage({ params }: { params: { slug: string } }) {
 *   const { data } = await db.get(params.slug, { namespace: "posts" });
 *   return <article>{data.content}</article>;
 * }
 * ```
 *
 * ## Write-buffer visibility lag
 *
 * FlexDB writes land in cache immediately and are readable via `get()` at once.
 * Objects appear in `list()` and `search()` only after the write-buffer flushes
 * to permanent storage — up to **~60 seconds** after the write.
 *
 * Set `revalidate` on cached list/search fetchers to a value larger than 60 s
 * (or use tag-only invalidation) to avoid serving stale-but-soon-consistent data.
 *
 * @module
 */

// ── Next.js extensions ─────────────────────────────────────────────────────

export { createFlexDBClient, getFlexDBClient } from "./src/client.ts";
export type { FlexDBNextClientOptions } from "./src/client.ts";

export { nsTag, keyTag, createCacheHelpers, createDedupHelpers, createAfterHelpers } from "./src/cache.ts";
export type {
  NextCacheDeps,
  FlexCacheHelpers,
  WrapOptions,
  ReactDedupDeps,
  DedupHelpers,
  AfterDeps,
  AfterHelpers,
} from "./src/cache.ts";

export { generateFlexStaticParams } from "./src/static.ts";
export type { GenerateStaticParamsOptions } from "./src/static.ts";

export { getTokenFromHeaders, getTokenFromCookies } from "./src/headers.ts";
export type { HeadersLike, CookiesLike } from "./src/headers.ts";

// ── Re-export flex-db-react ────────────────────────────────────────────────

export {
  FlexDBClient,
  NamespacedClient,
  createClient,
} from "@arctics/flex-db-react";

export type {
  // Config
  RetryConfig,
  FlexDBClientOptions,

  // Operation options
  OperationOptions,
  CreateOptions,
  SetOptions,
  GetOptions,
  DeleteOptions,
  ListOptions,
  SearchOptions,

  // Data shapes
  SearchParams,
  Filters,
  FilterOperators,

  // Bulk operation items
  BulkCreateItem,
  BulkSetItem,

  // Results
  HealthResult,
  CreateResult,
  SetResult,
  GetResult,
  DeleteResult,
  ListIdsResult,
  ListItemsResult,
  BulkGetItem,
  BulkGetResult,
  BulkCreateResultItem,
  BulkCreateResult,
  BulkSetResultItem,
  BulkSetResult,
  BulkDeleteResult,
} from "@arctics/flex-db-react";

export { FlexDBError, FlexDBNetworkError } from "@arctics/flex-db-react";
