/**
 * # Next.js Cache Helpers
 *
 * Utilities for integrating FlexDB reads and writes with three distinct Next.js
 * caching layers:
 *
 * | Layer | Helper | Scope |
 * |---|---|---|
 * | React per-render dedup | {@link createDedupHelpers} | Single render tree (per request) |
 * | Next.js Data Cache | {@link createCacheHelpers} | Persistent across requests, tag-invalidatable |
 * | Post-response background | {@link createAfterHelpers} | Runs after response is sent |
 *
 * ## Tag naming convention
 *
 * Every FlexDB namespace and key maps to a predictable cache tag string:
 *
 * | Helper | Tag produced |
 * |---|---|
 * | `nsTag("users")` | `"flexdb:ns:users"` |
 * | `keyTag("users", "user:42")` | `"flexdb:key:users:user:42"` |
 *
 * Use these tags consistently across `unstable_cache` wraps, `revalidateTag`
 * calls, and `"use cache"` functions so Next.js can invalidate exactly the
 * right entries when data changes.
 *
 * ## Setup
 *
 * ```ts
 * // lib/db.ts
 * import { createFlexDBClient, createCacheHelpers, createDedupHelpers, createAfterHelpers } from "@arctics/flex-db-nextjs";
 * import { unstable_cache, revalidateTag } from "next/cache";
 * import { cache } from "react";
 * import { after } from "next/server";
 *
 * export const db    = createFlexDBClient();
 * export const cacheHelpers = createCacheHelpers({ unstable_cache, revalidateTag });
 * export const dedup        = createDedupHelpers({ cache });
 * export const bg           = createAfterHelpers({ after, revalidateTag });
 * ```
 *
 * ## Cached reads (Server Components)
 *
 * **Important:** call `cache.wrap()` at **module scope**, not inside a component
 * or function. `unstable_cache` creates a persistent cache entry — calling it on
 * every render creates a new entry each time and defeats the cache.
 *
 * ```ts
 * // app/users/_data.ts  ← define cached fetchers here
 * import { db } from "@/lib/db";
 * import { cache } from "@/lib/cache";
 *
 * export const listUsers = cache.wrap(
 *   () => db.list({ namespace: "users", hydrate: true }),
 *   ["flexdb", "users", "list"],
 *   { ns: "users", revalidate: 60 },
 * );
 *
 * export const getUser = cache.wrap(
 *   (id: string) => db.get(id, { namespace: "users" }),
 *   ["flexdb", "users", "get"],
 *   { ns: "users", revalidate: 300 },
 * );
 * ```
 *
 * ```ts
 * // app/users/page.tsx (Server Component)
 * import { listUsers } from "./_data";
 *
 * export default async function UsersPage() {
 *   const { items } = await listUsers();
 *   return <ul>{items.map(({ key, data }) => <li key={key}>{data.name}</li>)}</ul>;
 * }
 * ```
 *
 * ## Tagged revalidation (Server Actions)
 *
 * ```ts
 * // app/actions/users.ts
 * "use server";
 * import { db } from "@/lib/db";
 * import { cache } from "@/lib/cache";
 *
 * export async function updateUser(id: string, data: User) {
 *   await db.set(id, data, { namespace: "users" });
 *   // Invalidate this specific user's cache entry, then the whole list
 *   cache.revalidateKey("users", id);
 *   cache.revalidateNs("users");
 * }
 * ```
 *
 * @module
 */

// ── Tag helpers ────────────────────────────────────────────────────────────

/**
 * Returns the standard FlexDB cache tag for an entire namespace.
 *
 * Use this tag to invalidate all cached reads that touch any object in `ns`.
 * Pair with `cache.revalidateNs(ns)` in Server Actions that perform bulk
 * mutations, create new objects, or delete from a namespace.
 *
 * @param ns - The FlexDB namespace (e.g. `"users"`, `"posts"`).
 * @returns A cache tag string in the form `"flexdb:ns:{ns}"`.
 *
 * @example
 * ```ts
 * nsTag("users")   // "flexdb:ns:users"
 * nsTag("posts")   // "flexdb:ns:posts"
 * ```
 */
export function nsTag(ns: string): string {
  return `flexdb:ns:${ns}`;
}

/**
 * Returns the standard FlexDB cache tag for a specific object key.
 *
 * Use this tag to invalidate cached reads that fetch exactly one object.
 * Pair with `cache.revalidateKey(ns, key)` in Server Actions that update or
 * delete a specific object.
 *
 * @param ns  - The FlexDB namespace (e.g. `"users"`).
 * @param key - The object key (e.g. `"user:42"`).
 * @returns A cache tag string in the form `"flexdb:key:{ns}:{key}"`.
 *
 * @example
 * ```ts
 * keyTag("users", "user:42")   // "flexdb:key:users:user:42"
 * keyTag("posts", "post-abc")  // "flexdb:key:posts:post-abc"
 * ```
 */
export function keyTag(ns: string, key: string): string {
  return `flexdb:key:${ns}:${key}`;
}

// ── Types ──────────────────────────────────────────────────────────────────

/**
 * The minimal subset of `next/cache` required by {@link createCacheHelpers}.
 *
 * Pass `unstable_cache` and `revalidateTag` imported directly from `next/cache`:
 *
 * ```ts
 * import { unstable_cache, revalidateTag } from "next/cache";
 * import { createCacheHelpers } from "@arctics/flex-db-nextjs";
 *
 * export const cache = createCacheHelpers({ unstable_cache, revalidateTag });
 * ```
 */
export interface NextCacheDeps {
  /**
   * `unstable_cache` from `next/cache`.
   * Wraps an async function with the Next.js Data Cache, keyed by `keyParts`
   * and optionally scoped to cache tags and a revalidation interval.
   */
  // deno-lint-ignore no-explicit-any
  unstable_cache: <T extends (...args: any[]) => Promise<any>>(
    fn: T,
    keyParts?: string[],
    options?: {
      /** Cache tags for targeted invalidation via `revalidateTag`. */
      tags?: string[];
      /**
       * Time-based revalidation interval in seconds.
       * Pass `false` to disable time-based revalidation entirely (tag-only).
       */
      revalidate?: number | false;
    },
  ) => T;
  /**
   * `revalidateTag` from `next/cache`.
   * Marks all cached entries carrying the given tag as stale.
   */
  revalidateTag: (tag: string) => void;
}

/**
 * Options for {@link FlexCacheHelpers.wrap}.
 */
export interface WrapOptions {
  /**
   * Automatically attaches `nsTag(ns)` (`"flexdb:ns:{ns}"`) to the
   * `unstable_cache` tags array. Invalidated by {@link FlexCacheHelpers.revalidateNs}.
   *
   * Set this whenever the cached function reads from an entire namespace (e.g.
   * `list`, `search`) or when you want namespace-wide invalidation to cover it.
   */
  ns?: string;
  /**
   * Automatically attaches `keyTag(ns, key)` (`"flexdb:key:{ns}:{key}"`) to the
   * `unstable_cache` tags array. Requires `ns` to also be set.
   * Invalidated by {@link FlexCacheHelpers.revalidateKey}.
   *
   * Set this when the cached function reads a single known key.
   */
  key?: string;
  /**
   * Additional explicit cache tags to attach alongside the FlexDB tags.
   * Useful for cross-cutting tags shared with non-FlexDB data.
   */
  tags?: string[];
  /**
   * Time-based revalidation interval in seconds.
   * Pass `false` to opt out of time-based revalidation entirely and rely
   * solely on tag invalidation via {@link FlexCacheHelpers.revalidateNs} /
   * {@link FlexCacheHelpers.revalidateKey}.
   *
   * Omitting this field uses Next.js's default behaviour (revalidate on every
   * request unless a `Cache-Control` header or global `revalidate` export
   * applies).
   */
  revalidate?: number | false;
}

/**
 * Cache helpers returned by {@link createCacheHelpers}.
 */
export interface FlexCacheHelpers {
  /**
   * Wraps an async function with `unstable_cache`, automatically attaching
   * FlexDB namespace and/or key cache tags based on the `options` provided.
   *
   * **Call at module scope** — not inside a component or Server Action.
   * `unstable_cache` creates a persistent cache entry identified by `keyParts`.
   * Calling `wrap` inside a render function creates a new, disconnected entry
   * on every render and the cache is never reused.
   *
   * The wrapped function's signature is preserved exactly: the same arguments
   * you pass to the original function can be passed to the cached version.
   *
   * @param fn       - The async function to cache.
   * @param keyParts - Stable string array that uniquely identifies this cache
   *   entry. Use distinct key parts for different operations:
   *   `["flexdb", ns, "get"]` for a getter, `["flexdb", ns, "list"]` for a
   *   lister. Next.js appends the call arguments automatically.
   * @param options  - Tags and revalidation settings. FlexDB tags are generated
   *   automatically from `ns` and `key` when provided.
   * @returns The original function wrapped with `unstable_cache`. Call it as
   *   you would the original — Next.js handles the cache transparently.
   *
   * @example Single-key getter (tag by namespace + key)
   * ```ts
   * // app/users/_data.ts — define at module scope
   * export const getUser = cache.wrap(
   *   (id: string) => db.get<User>(id, { namespace: "users" }),
   *   ["flexdb", "users", "get"],
   *   { ns: "users", revalidate: 300 },
   * );
   *
   * // app/users/[id]/page.tsx (Server Component)
   * const { data } = await getUser(params.id);
   * ```
   *
   * @example Namespace-wide list (tag by namespace only)
   * ```ts
   * export const listUsers = cache.wrap(
   *   () => db.list({ namespace: "users", hydrate: true }),
   *   ["flexdb", "users", "list"],
   *   { ns: "users", revalidate: 60 },
   * );
   * ```
   *
   * @example Search with filters (tag by namespace, no time-based revalidation)
   * ```ts
   * export const findActiveUsers = cache.wrap(
   *   () => db.search({ namespace: "users", filters: { active: { eq: true } } }),
   *   ["flexdb", "users", "search", "active"],
   *   { ns: "users", revalidate: false },
   * );
   * ```
   *
   * @example Custom tags alongside FlexDB tags
   * ```ts
   * export const getDashboard = cache.wrap(
   *   () => db.get("config", { namespace: "settings" }),
   *   ["flexdb", "settings", "config"],
   *   { ns: "settings", tags: ["dashboard"], revalidate: 3600 },
   * );
   * ```
   */
  // deno-lint-ignore no-explicit-any
  wrap<T extends (...args: any[]) => Promise<any>>(
    fn: T,
    keyParts: string[],
    options?: WrapOptions,
  ): T;

  /**
   * Marks all cached entries tagged with `"flexdb:ns:{ns}"` as stale.
   *
   * Call this in Server Actions after any write that affects an entire
   * namespace: creating new objects, bulk mutations, or bulk deletes.
   * Combined with {@link revalidateKey} when also updating a specific entry.
   *
   * Must be called from a Server Action, Route Handler, or other
   * server-side context where `revalidateTag` is allowed.
   *
   * @param ns - The FlexDB namespace to invalidate.
   *
   * @example
   * ```ts
   * "use server";
   * export async function createPost(data: Post) {
   *   await db.create(data, { namespace: "posts" });
   *   cache.revalidateNs("posts"); // re-fetch list, search, etc.
   * }
   * ```
   */
  revalidateNs(ns: string): void;

  /**
   * Marks all cached entries tagged with `"flexdb:key:{ns}:{key}"` as stale.
   *
   * Call this in Server Actions after updating or deleting a specific object.
   * Follow with {@link revalidateNs} when the mutation should also refresh
   * namespace-wide reads such as lists or search results.
   *
   * Must be called from a Server Action, Route Handler, or other
   * server-side context where `revalidateTag` is allowed.
   *
   * @param ns  - The FlexDB namespace.
   * @param key - The specific object key that changed.
   *
   * @example
   * ```ts
   * "use server";
   * export async function updatePost(id: string, data: Post) {
   *   await db.set(id, data, { namespace: "posts" });
   *   cache.revalidateKey("posts", id); // re-fetch this post
   *   cache.revalidateNs("posts");      // re-fetch list/search that includes it
   * }
   * ```
   */
  revalidateKey(ns: string, key: string): void;
}

// ── createCacheHelpers ─────────────────────────────────────────────────────

/**
 * Creates a set of Next.js Data Cache helpers pre-wired to `unstable_cache`
 * and `revalidateTag` from `next/cache`.
 *
 * Call this **once at module scope** in a shared file (e.g. `lib/cache.ts`)
 * and export the result. Server Components, Server Actions, and Route Handlers
 * import from that file.
 *
 * This factory uses dependency injection so that `@arctics/flex-db-nextjs`
 * does not import `next/cache` directly — your Next.js project provides those
 * functions. This approach:
 * - Avoids bundling Next.js internals into the SDK.
 * - Works with every Next.js version that exports `unstable_cache` and
 *   `revalidateTag` from `next/cache` (Next.js 14+).
 * - Keeps your editor's TypeScript inference accurate since the functions come
 *   from your installed version of Next.js.
 *
 * @param deps - `{ unstable_cache, revalidateTag }` from `next/cache`.
 * @returns A {@link FlexCacheHelpers} object with `wrap`, `revalidateNs`, and
 *   `revalidateKey`.
 *
 * @example Standard setup
 * ```ts
 * // lib/cache.ts
 * import { createCacheHelpers } from "@arctics/flex-db-nextjs";
 * import { unstable_cache, revalidateTag } from "next/cache";
 *
 * export const cache = createCacheHelpers({ unstable_cache, revalidateTag });
 * ```
 *
 * @example Full pattern — db + cache in one file
 * ```ts
 * // lib/db.ts
 * import { createFlexDBClient, createCacheHelpers } from "@arctics/flex-db-nextjs";
 * import { unstable_cache, revalidateTag } from "next/cache";
 *
 * export const db    = createFlexDBClient();
 * export const cache = createCacheHelpers({ unstable_cache, revalidateTag });
 * ```
 *
 * @example Defining cached fetchers
 * ```ts
 * // app/users/_data.ts — at module scope
 * import { db, cache } from "@/lib/db";
 *
 * export const listUsers = cache.wrap(
 *   () => db.list({ namespace: "users", hydrate: true }),
 *   ["flexdb", "users", "list"],
 *   { ns: "users", revalidate: 60 },
 * );
 *
 * export const getUser = cache.wrap(
 *   (id: string) => db.get(id, { namespace: "users" }),
 *   ["flexdb", "users", "get"],
 *   { ns: "users", revalidate: 300 },
 * );
 * ```
 *
 * @example Server Action with revalidation
 * ```ts
 * // app/actions/users.ts
 * "use server";
 * import { db, cache } from "@/lib/db";
 * import { revalidatePath } from "next/cache";
 *
 * export async function updateUser(id: string, data: User) {
 *   await db.set(id, data, { namespace: "users" });
 *   cache.revalidateKey("users", id);
 *   cache.revalidateNs("users");
 *   revalidatePath("/users");  // optionally revalidate a route too
 * }
 * ```
 */
export function createCacheHelpers(deps: NextCacheDeps): FlexCacheHelpers {
  return {
    // deno-lint-ignore no-explicit-any
    wrap<T extends (...args: any[]) => Promise<any>>(
      fn: T,
      keyParts: string[],
      options: WrapOptions = {},
    ): T {
      const tags: string[] = [...(options.tags ?? [])];
      if (options.ns) {
        tags.push(nsTag(options.ns));
      }
      if (options.ns && options.key) {
        tags.push(keyTag(options.ns, options.key));
      }

      return deps.unstable_cache(fn, keyParts, {
        tags: tags.length > 0 ? tags : undefined,
        revalidate: options.revalidate,
      });
    },

    revalidateNs(ns: string): void {
      deps.revalidateTag(nsTag(ns));
    },

    revalidateKey(ns: string, key: string): void {
      deps.revalidateTag(keyTag(ns, key));
    },
  };
}

// ── createDedupHelpers ─────────────────────────────────────────────────────

/**
 * The minimal React dependency required by {@link createDedupHelpers}.
 */
export interface ReactDedupDeps {
  /**
   * `cache` from `react` (React 18+).
   * Memoises a function so that calls with identical arguments are served from
   * the same in-flight promise within a single React render tree.
   */
  // deno-lint-ignore no-explicit-any
  cache: <T extends (...args: any[]) => Promise<any>>(fn: T) => T;
}

/**
 * Helpers returned by {@link createDedupHelpers}.
 */
export interface DedupHelpers {
  /**
   * Wraps an async function with React's `cache()` so that multiple Server
   * Components calling it with the same arguments share a single in-flight
   * request within the same render tree.
   *
   * **Call at module scope** — not inside a component. `cache()` creates a
   * memoised version of the function; calling `withDedup` inside a component
   * creates a new, non-shared instance on every render.
   *
   * **Scope:** Per-request only. The memo is cleared between requests.
   * For persistent caching across requests use {@link FlexCacheHelpers.wrap}
   * (`unstable_cache`) instead.
   *
   * @example
   * ```ts
   * // lib/users.ts — define at module scope
   * import { db, dedup } from "@/lib/db";
   *
   * // Three Server Components calling getUser("user:42") in the same render
   * // result in ONE HTTP request, not three.
   * export const getUser = dedup.withDedup(
   *   (id: string) => db.get(id, { namespace: "users" }),
   * );
   * ```
   */
  // deno-lint-ignore no-explicit-any
  withDedup<T extends (...args: any[]) => Promise<any>>(fn: T): T;
}

/**
 * Creates a helper that wraps FlexDB fetchers with React's `cache()` for
 * per-render-tree request deduplication.
 *
 * In the Next.js App Router, multiple Server Components in the same render
 * tree may independently fetch the same FlexDB object. Without deduplication,
 * each component issues a separate HTTP request. `React.cache()` memoises the
 * function: calls with identical arguments share a single in-flight promise,
 * collapsing N requests into one.
 *
 * This is **different** from `unstable_cache` ({@link createCacheHelpers}):
 * - `React.cache()` — per-request memory only; cleared after every response
 * - `unstable_cache` — persistent across requests; invalidated via tags
 *
 * Use both together for maximum efficiency: `withDedup` prevents redundant
 * network calls within one render, `cache.wrap` prevents redundant calls
 * across renders.
 *
 * @param deps - `{ cache }` from `react`.
 * @returns A {@link DedupHelpers} object with a single `withDedup` method.
 *
 * @example Setup
 * ```ts
 * // lib/db.ts
 * import { cache } from "react";
 * import { createDedupHelpers } from "@arctics/flex-db-nextjs";
 *
 * export const dedup = createDedupHelpers({ cache });
 * ```
 *
 * @example Module-scope deduplicated fetcher
 * ```ts
 * // lib/users.ts
 * import { db, dedup } from "@/lib/db";
 *
 * export const getUser = dedup.withDedup(
 *   (id: string) => db.get(id, { namespace: "users" }),
 * );
 *
 * // app/users/[id]/page.tsx
 * // app/users/[id]/sidebar.tsx
 * // app/users/[id]/header.tsx
 * // — all three call getUser(id) but only ONE HTTP request is made
 * ```
 *
 * @example Combine with unstable_cache for full two-layer caching
 * ```ts
 * // lib/users.ts
 * import { db, cacheHelpers, dedup } from "@/lib/db";
 *
 * // Layer 1: unstable_cache — persists across requests, tag-invalidatable
 * const cachedGet = cacheHelpers.wrap(
 *   (id: string) => db.get(id, { namespace: "users" }),
 *   ["flexdb", "users", "get"],
 *   { ns: "users", revalidate: 300 },
 * );
 *
 * // Layer 2: React.cache — deduplicates within a single render tree
 * export const getUser = dedup.withDedup(cachedGet);
 * ```
 */
export function createDedupHelpers(deps: ReactDedupDeps): DedupHelpers {
  return {
    // deno-lint-ignore no-explicit-any
    withDedup<T extends (...args: any[]) => Promise<any>>(fn: T): T {
      return deps.cache(fn);
    },
  };
}

// ── createAfterHelpers ─────────────────────────────────────────────────────

/**
 * Dependencies required by {@link createAfterHelpers}.
 */
export interface AfterDeps {
  /**
   * `after` from `next/server` (Next.js 15+).
   * Schedules a callback to execute after the current response (or
   * pre-render) has finished streaming to the client.
   */
  after: (fn: () => void | Promise<void>) => void;
  /**
   * `revalidateTag` from `next/cache`.
   */
  revalidateTag: (tag: string) => void;
}

/**
 * Helpers returned by {@link createAfterHelpers}.
 */
export interface AfterHelpers {
  /**
   * Schedules `revalidateTag(nsTag(ns))` to run **after** the response is
   * sent. The current request is not blocked.
   *
   * Use this in Server Actions or Route Handlers when cache invalidation
   * should not increase the user-visible latency of a mutation.
   *
   * @param ns - The FlexDB namespace to invalidate in the background.
   *
   * @example
   * ```ts
   * "use server";
   * export async function createPost(data: Post) {
   *   const { key } = await db.create(data, { namespace: "posts" });
   *   bg.afterRevalidateNs("posts"); // user sees response immediately
   *   return key;
   * }
   * ```
   */
  afterRevalidateNs(ns: string): void;

  /**
   * Schedules `revalidateTag(keyTag(ns, key))` to run **after** the response
   * is sent. The current request is not blocked.
   *
   * @param ns  - The FlexDB namespace.
   * @param key - The specific object key that changed.
   *
   * @example
   * ```ts
   * "use server";
   * export async function updatePost(id: string, data: Post) {
   *   await db.set(id, data, { namespace: "posts" });
   *   bg.afterRevalidateKey("posts", id); // non-blocking invalidation
   *   bg.afterRevalidateNs("posts");
   * }
   * ```
   */
  afterRevalidateKey(ns: string, key: string): void;
}

/**
 * Creates helpers that schedule FlexDB cache invalidation to run **after**
 * the current response has been sent, using Next.js 15's `after()` API.
 *
 * ### Why this matters
 *
 * `revalidateTag` is fast, but it is still work done synchronously before
 * the response completes. In latency-sensitive Server Actions, deferring
 * invalidation to the background means the user sees the mutation result
 * immediately without waiting for cache housekeeping.
 *
 * ### When to use
 *
 * - Prefer `afterRevalidate*` when mutation latency matters and stale-for-a-
 *   render-cycle is acceptable.
 * - Use synchronous `cache.revalidateNs` / `cache.revalidateKey` when the
 *   next render **must** see fresh data (e.g. the same action redirects to
 *   the updated page).
 *
 * ### Write-buffer note
 *
 * FlexDB writes land in the cache tier immediately but may take up to ~60 s
 * to appear in `list` / `search`. Scheduling `revalidateTag` with `after()`
 * fires *after the HTTP response* — which is still well before the write-
 * buffer flush. Consider adding a delay or accepting the ~60 s lag for list
 * and search results.
 *
 * @param deps - `{ after }` from `next/server` and `{ revalidateTag }` from
 *   `next/cache`.
 * @returns An {@link AfterHelpers} object with `afterRevalidateNs` and
 *   `afterRevalidateKey`.
 *
 * @example Setup
 * ```ts
 * // lib/db.ts
 * import { after } from "next/server";
 * import { revalidateTag } from "next/cache";
 * import { createAfterHelpers } from "@arctics/flex-db-nextjs";
 *
 * export const bg = createAfterHelpers({ after, revalidateTag });
 * ```
 *
 * @example Non-blocking Server Action
 * ```ts
 * // app/actions/posts.ts
 * "use server";
 * import { db, bg } from "@/lib/db";
 *
 * export async function createPost(data: Post) {
 *   const { key } = await db.create(data, { namespace: "posts" });
 *   // Response is sent. Cache is invalidated in the background.
 *   bg.afterRevalidateNs("posts");
 *   return key;
 * }
 *
 * export async function updatePost(id: string, data: Post) {
 *   await db.set(id, data, { namespace: "posts" });
 *   bg.afterRevalidateKey("posts", id);
 *   bg.afterRevalidateNs("posts");
 * }
 * ```
 *
 * @example Combining blocking and non-blocking invalidation
 * ```ts
 * "use server";
 * import { db, cacheHelpers, bg } from "@/lib/db";
 * import { redirect } from "next/navigation";
 *
 * export async function deletePost(id: string) {
 *   await db.delete(id, { namespace: "posts" });
 *   // Must be synchronous: we're about to redirect to /posts which renders the list
 *   cacheHelpers.revalidateNs("posts");
 *   redirect("/posts");
 * }
 *
 * export async function likePost(id: string) {
 *   await db.set(id, { ...data, likes: data.likes + 1 }, { namespace: "posts" });
 *   // Non-blocking: caller stays on the same page; stale-for-one-cycle is fine
 *   bg.afterRevalidateKey("posts", id);
 * }
 * ```
 */
export function createAfterHelpers(deps: AfterDeps): AfterHelpers {
  return {
    afterRevalidateNs(ns: string): void {
      deps.after(() => deps.revalidateTag(nsTag(ns)));
    },

    afterRevalidateKey(ns: string, key: string): void {
      deps.after(() => deps.revalidateTag(keyTag(ns, key)));
    },
  };
}
