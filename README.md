# @arctics/flex-db-nextjs

Next.js integration layer for [@arctics/flex-db-react](https://jsr.io/@arctics/flex-db-react) — environment-variable auto-configuration, `unstable_cache` wrapping with FlexDB-namespaced tags, tagged revalidation for Server Actions, and bearer-token helpers for the App Router.

All exports from `@arctics/flex-db-react` are re-exported here. One import covers the full API surface.

---

## Features

- **Environment auto-config** — `createFlexDBClient()` reads `FLEXDB_API_KEY` and `FLEXDB_URL` from `process.env`
- **Singleton client** — `getFlexDBClient()` returns a shared module-level instance that persists across requests
- **`unstable_cache` integration** — `createCacheHelpers()` wraps reads with consistent FlexDB cache tags and time-based revalidation
- **Per-render deduplication** — `createDedupHelpers()` uses `React.cache()` so multiple Server Components fetching the same key share one in-flight request
- **Non-blocking invalidation** — `createAfterHelpers()` uses `after()` (Next.js 15) to revalidate cache tags after the response is sent
- **Tag-based revalidation** — `revalidateNs()` and `revalidateKey()` invalidate exactly the right cache entries after a mutation
- **Static generation** — `generateFlexStaticParams()` paginates a namespace at build time for `generateStaticParams`
- **Standard tag naming** — `nsTag()` and `keyTag()` generate predictable tag strings compatible with any Next.js cache primitive
- **Header helpers** — extract bearer tokens from `Request.headers`, `next/headers`, and cookie stores

---

## Requirements

- **Next.js 14+** with the App Router
- **Node.js 18+**
- `@arctics/flex-db-react ^2.6.0` (installed automatically)

---

## Installation

```bash
# npm
npx jsr add @arctics/flex-db-nextjs

# pnpm
pnpm dlx jsr add @arctics/flex-db-nextjs

# yarn
yarn dlx jsr add @arctics/flex-db-nextjs

# Bun
bunx jsr add @arctics/flex-db-nextjs

# Deno
deno add jsr:@arctics/flex-db-nextjs
```

---

## Environment Variables

Add these to `.env.local` (never commit this file):

```bash
# .env.local
FLEXDB_API_KEY=eyJhbGci...   # RS256 JWT from your FlexDB dashboard
FLEXDB_URL=https://eu.flex.arctics.dev
```

> **Security:** `FLEXDB_API_KEY` is a server-only secret. Do **not** prefix it with `NEXT_PUBLIC_` — doing so would embed it in the browser bundle.

---

## Recommended Setup

Create `lib/db.ts` once and import from it everywhere:

```ts
// lib/db.ts
import {
  createFlexDBClient,
  createCacheHelpers,
  createDedupHelpers,
  createAfterHelpers,
} from "@arctics/flex-db-nextjs";
import { unstable_cache, revalidateTag } from "next/cache";
import { cache } from "react";
import { after } from "next/server"; // Next.js 15+

export const db           = createFlexDBClient(); // reads FLEXDB_API_KEY + FLEXDB_URL
export const cacheHelpers = createCacheHelpers({ unstable_cache, revalidateTag });
export const dedup        = createDedupHelpers({ cache });
export const bg           = createAfterHelpers({ after, revalidateTag });
```

> **Next.js 14 users:** `after` is not available before Next.js 15. Omit `createAfterHelpers` and use synchronous `cacheHelpers.revalidateNs` / `cacheHelpers.revalidateKey` instead.

---

## Patterns

### Server Components — cached reads

Define cached fetchers at **module scope** (not inside a component). `unstable_cache` creates a persistent cache entry keyed by `keyParts` — calling it on every render creates a new, disconnected entry each time.

```ts
// app/users/_data.ts
import { db, cache } from "@/lib/db";

// Revalidates every 60 s and whenever cache.revalidateNs("users") is called
export const listUsers = cache.wrap(
  () => db.list({ namespace: "users", hydrate: true }),
  ["flexdb", "users", "list"],
  { ns: "users", revalidate: 60 },
);

// Revalidates after 5 min and whenever cache.revalidateKey("users", id) is called
export const getUser = cache.wrap(
  (id: string) => db.get(id, { namespace: "users" }),
  ["flexdb", "users", "get"],
  { ns: "users", revalidate: 300 },
);
```

```ts
// app/users/page.tsx (Server Component)
import { listUsers } from "./_data";

export default async function UsersPage() {
  const { items } = await listUsers();
  return (
    <ul>
      {items.map(({ key, data }) => (
        <li key={key}>{data.name}</li>
      ))}
    </ul>
  );
}
```

```ts
// app/users/[id]/page.tsx (Server Component)
import { getUser } from "../_data";

export default async function UserPage({ params }: { params: { id: string } }) {
  const { data } = await getUser(params.id);
  return <pre>{JSON.stringify(data, null, 2)}</pre>;
}
```

---

### Server Actions — mutations with revalidation

```ts
// app/actions/users.ts
"use server";
import { db, cache } from "@/lib/db";
import { revalidatePath } from "next/cache";

export async function createUser(data: User) {
  const { key } = await db.create(data, { namespace: "users" });
  cache.revalidateNs("users");       // bust listUsers
  revalidatePath("/users");          // optionally re-render the route
  return key;
}

export async function updateUser(id: string, data: User) {
  await db.set(id, data, { namespace: "users" });
  cache.revalidateKey("users", id);  // bust getUser(id)
  cache.revalidateNs("users");       // bust listUsers
}

export async function deleteUser(id: string) {
  await db.delete(id, { namespace: "users" });
  cache.revalidateKey("users", id);
  cache.revalidateNs("users");
}
```

---

### Request deduplication — `React.cache()`

When multiple Server Components in the same render tree call the same fetcher
with identical arguments, `withDedup` collapses them into a single in-flight
request. Without it, three components each fetching `getUser("user:42")` issue
three separate HTTP calls.

Define deduplicated fetchers at **module scope** — not inside components:

```ts
// lib/users.ts
import { db, cacheHelpers, dedup } from "@/lib/db";

// Layer 1: unstable_cache — persists across requests, tag-invalidatable
const cachedGetUser = cacheHelpers.wrap(
  (id: string) => db.get(id, { namespace: "users" }),
  ["flexdb", "users", "get"],
  { ns: "users", revalidate: 300 },
);

// Layer 2: React.cache() — deduplicates within a single render tree
export const getUser = dedup.withDedup(cachedGetUser);
```

```tsx
// Three separate Server Components — ONE HTTP request
// app/users/[id]/page.tsx
// app/users/[id]/sidebar.tsx
// app/users/[id]/header.tsx
import { getUser } from "@/lib/users";

export default async function Header({ params }: { params: { id: string } }) {
  const { data } = await getUser(params.id); // deduplicated
  return <h1>{data.name}</h1>;
}
```

| | `React.cache()` | `unstable_cache` |
|---|---|---|
| Scope | One render tree (per request) | Persistent across all requests |
| Cleared by | End of request | `revalidateTag` or time |
| Use for | Same-render dedup | Cross-request caching |

---

### Non-blocking invalidation — `after()` (Next.js 15)

`createAfterHelpers` uses `after()` from `next/server` to schedule cache
invalidation *after* the response is sent. The user sees the mutation result
immediately without waiting for cache housekeeping.

```ts
// app/actions/posts.ts
"use server";
import { db, cacheHelpers, bg } from "@/lib/db";
import { redirect } from "next/navigation";

// Non-blocking: user gets response immediately, cache is invalidated in background
export async function createPost(data: Post) {
  const { key } = await db.create(data, { namespace: "posts" });
  bg.afterRevalidateNs("posts");
  return key;
}

export async function updatePost(id: string, data: Post) {
  await db.set(id, data, { namespace: "posts" });
  bg.afterRevalidateKey("posts", id);
  bg.afterRevalidateNs("posts");
}

// Blocking (synchronous): must see fresh data before redirect
export async function deletePost(id: string) {
  await db.delete(id, { namespace: "posts" });
  cacheHelpers.revalidateNs("posts"); // synchronous — next render sees fresh list
  redirect("/posts");
}
```

> **When to use each:**
> - `bg.afterRevalidate*` — user stays on the same page; stale-for-one-cycle is fine
> - `cacheHelpers.revalidate*` — you're redirecting to a page that must render fresh data

---

### Static generation — `generateStaticParams`

`generateFlexStaticParams` enumerates all keys in a FlexDB namespace at build
time, returning them in the shape Next.js expects from `generateStaticParams`.
Internally uses `paginateList` so arbitrarily large namespaces are handled
without memory issues.

```ts
// app/posts/[slug]/page.tsx
import { generateFlexStaticParams } from "@arctics/flex-db-nextjs";
import { db } from "@/lib/db";

// Pre-renders a static page for every key in the "posts" namespace
export const generateStaticParams = () =>
  generateFlexStaticParams(db, { namespace: "posts", paramName: "slug" });

export default async function PostPage({ params }: { params: { slug: string } }) {
  const { data } = await db.get(params.slug, { namespace: "posts" });
  return <article>{data.content}</article>;
}
```

```ts
// Nested route — app/[category]/[id]/page.tsx
export async function generateStaticParams() {
  const params = await generateFlexStaticParams(db, {
    namespace: "featured-products",
    paramName: "id",
  });
  return params.map(p => ({ category: "featured", id: p.id }));
}
```

```ts
// With a NamespacedClient
const posts = db.namespace("posts");
export const generateStaticParams = () =>
  generateFlexStaticParams(posts, { paramName: "slug" });
```

---

### `"use cache"` directive (Next.js 15)

For Next.js 15's `"use cache"` server directive, use `nsTag` and `keyTag`
directly with `cacheTag` from `next/cache` inside the function:

```ts
// app/posts/_data.ts
import { cacheTag, cacheLife } from "next/cache";
import { nsTag, keyTag } from "@arctics/flex-db-nextjs";
import { db } from "@/lib/db";

export async function listPosts() {
  "use cache";
  cacheTag(nsTag("posts"));    // "flexdb:ns:posts"
  cacheLife("minutes");
  return db.list({ namespace: "posts", hydrate: true });
}

export async function getPost(id: string) {
  "use cache";
  cacheTag(nsTag("posts"), keyTag("posts", id));
  cacheLife("hours");
  return db.get(id, { namespace: "posts" });
}
```

Invalidation remains the same — `revalidateTag(nsTag("posts"))` invalidates all
functions tagged with `"flexdb:ns:posts"` regardless of whether they used
`unstable_cache` or the `"use cache"` directive.

---

### Route Handlers — per-request auth

When the client's JWT arrives in an `Authorization` header, create a per-request client rather than using the singleton:

```ts
// app/api/posts/route.ts
import {
  getTokenFromHeaders,
  createFlexDBClient,
  FlexDBError,
} from "@arctics/flex-db-nextjs";

export async function GET(req: Request) {
  const token = getTokenFromHeaders(req.headers);
  if (!token) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = createFlexDBClient({ apiKey: token });

  try {
    const { items } = await db.list({ namespace: "posts", hydrate: true });
    return Response.json({ items });
  } catch (err) {
    if (err instanceof FlexDBError) {
      return Response.json({ error: err.code }, { status: err.status });
    }
    throw err;
  }
}

export async function POST(req: Request) {
  const token = getTokenFromHeaders(req.headers);
  if (!token) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const db   = createFlexDBClient({ apiKey: token });
  const { key } = await db.create(body, { namespace: "posts" });
  return Response.json({ key }, { status: 201 });
}
```

---

### Cookie-based per-request auth

When the JWT lives in a cookie (e.g. set by your auth layer):

```ts
// app/actions/notes.ts
"use server";
import { cookies } from "next/headers";
import { getTokenFromCookies, createFlexDBClient } from "@arctics/flex-db-nextjs";

export async function getUserNotes() {
  const token = getTokenFromCookies(await cookies());
  if (!token) throw new Error("Unauthorized");

  const db = createFlexDBClient({ apiKey: token });
  return db.list({ namespace: "notes", hydrate: true });
}
```

```ts
// app/dashboard/page.tsx (Server Component)
import { cookies } from "next/headers";
import { getTokenFromCookies, createFlexDBClient } from "@arctics/flex-db-nextjs";
import { redirect } from "next/navigation";

export default async function DashboardPage() {
  const token = getTokenFromCookies(await cookies(), "user_session");
  if (!token) redirect("/login");

  const db = createFlexDBClient({ apiKey: token });
  const { data } = await db.get("settings", { namespace: "configs" });
  return <Dashboard config={data} />;
}
```

---

### Middleware — token validation

`getTokenFromHeaders` also works with `NextRequest.headers` in Middleware:

```ts
// middleware.ts
import { NextRequest, NextResponse } from "next/server";
import { getTokenFromHeaders } from "@arctics/flex-db-nextjs";

export function middleware(req: NextRequest) {
  const token = getTokenFromHeaders(req.headers);
  if (!token) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/api/:path*"],
};
```

---

## Cache Tags Reference

The following tag strings are generated by the helpers in this package:

| Helper call | Tag string produced |
|---|---|
| `nsTag("users")` | `"flexdb:ns:users"` |
| `nsTag("posts")` | `"flexdb:ns:posts"` |
| `keyTag("users", "user:42")` | `"flexdb:key:users:user:42"` |
| `keyTag("posts", "post-abc")` | `"flexdb:key:posts:post-abc"` |

Use these strings directly in any Next.js cache primitive:

```ts
import { nsTag, keyTag } from "@arctics/flex-db-nextjs";
import { unstable_cache, revalidateTag } from "next/cache";

// Manual tag use with unstable_cache
const getData = unstable_cache(
  () => db.get("key", { namespace: "settings" }),
  ["my-settings"],
  { tags: [nsTag("settings"), keyTag("settings", "key")], revalidate: 3600 },
);

// Manual revalidation
revalidateTag(nsTag("settings"));
revalidateTag(keyTag("settings", "key"));
```

---

## Write-Buffer Visibility Lag

FlexDB writes (`set`, `create`, `bulkSet`, `bulkCreate`) land in the cache tier
immediately and are readable via `get()` at once. They are committed to permanent
storage asynchronously — **up to ~60 seconds** after the write.

**Impact on cached queries:**

| Operation | Available immediately |
|---|---|
| `db.get()` | ✅ Yes — served from cache tier |
| `db.delete()` | ✅ Yes |
| `db.list()` | ⏳ Up to ~60 s lag for new objects |
| `db.search()` | ⏳ Up to ~60 s lag for new objects |

**Recommendation:** set `revalidate` to a value greater than 60 s on cached
`list` and `search` fetchers, or use tag-only invalidation (`revalidate: false`)
and call `cache.revalidateNs()` explicitly from your Server Actions.

---

## API Reference

### `createFlexDBClient(options?)`

Creates a `FlexDBClient` for Next.js. Falls back to `process.env.FLEXDB_API_KEY`
and `process.env.FLEXDB_URL` when `apiKey`/`baseUrl` are omitted. Accepts all
options from `FlexDBClientOptions` in `@arctics/flex-db-react`.

### `getFlexDBClient()`

Returns the module-level singleton `FlexDBClient`. Created lazily on first call
using environment variables. Use this for the shared server client; use
`createFlexDBClient({ apiKey: token })` for per-request user clients.

### `createCacheHelpers(deps)`

Factory that accepts `{ unstable_cache, revalidateTag }` from `next/cache` and
returns a `FlexCacheHelpers` object with three methods:

- **`cache.wrap(fn, keyParts, options?)`** — wraps an async function with
  `unstable_cache`. Auto-attaches `nsTag` and `keyTag` when `options.ns` /
  `options.key` are set. Must be called at module scope.
- **`cache.revalidateNs(ns)`** — calls `revalidateTag(nsTag(ns))`.
- **`cache.revalidateKey(ns, key)`** — calls `revalidateTag(keyTag(ns, key))`.

### `createDedupHelpers(deps)`

Factory that accepts `{ cache }` from `react` and returns a `DedupHelpers`
object with one method:

- **`dedup.withDedup(fn)`** — wraps an async function with `React.cache()` so
  that calls with identical arguments are deduplicated within a single render
  tree. Per-request only — cleared after every response. Must be called at
  module scope.

### `createAfterHelpers(deps)`

Factory that accepts `{ after }` from `next/server` and `{ revalidateTag }`
from `next/cache`. Returns an `AfterHelpers` object:

- **`bg.afterRevalidateNs(ns)`** — schedules `revalidateTag(nsTag(ns))` to run
  after the current response is sent. Non-blocking.
- **`bg.afterRevalidateKey(ns, key)`** — schedules `revalidateTag(keyTag(ns, key))`
  after the response. Non-blocking.

### `generateFlexStaticParams(client, options?)`

Enumerates all keys in a FlexDB namespace for use as Next.js
`generateStaticParams`. Accepts a root `FlexDBClient` or a `NamespacedClient`.
Options: `namespace`, `paramName` (default `"id"`), `pageSize` (default `1000`).

### `nsTag(ns)`

Returns `"flexdb:ns:{ns}"` — the standard cache tag for an entire FlexDB namespace.

### `keyTag(ns, key)`

Returns `"flexdb:key:{ns}:{key}"` — the standard cache tag for a specific object.

### `getTokenFromHeaders(headers)`

Extracts the bearer token from an `Authorization: Bearer <token>` header.
Accepts any object with a `get(name: string): string | null` method — including
`Request.headers`, `ReadonlyHeaders` from `next/headers`, and `NextRequest.headers`.
Returns the JWT string or `null`.

### `getTokenFromCookies(cookieStore, cookieName?)`

Extracts a JWT from a cookie. `cookieName` defaults to `"flexdb_token"`.
Accepts any object with a `get(name: string): { value: string } | undefined`
method — including the result of `await cookies()` from `next/headers` and
`NextRequest.cookies`. Returns the cookie value string or `null`.

---

## Base SDK

All client, type, and error exports from `@arctics/flex-db-react` are
available from this package:

```ts
import {
  // Client
  createClient, FlexDBClient, NamespacedClient,

  // Errors
  FlexDBError, FlexDBNetworkError,

  // Types
  FlexDBClientOptions, SearchParams, Filters, /* ... */
} from "@arctics/flex-db-nextjs";
```

For React hooks (`useGet`, `useCreate`, `useList`, etc.) and the
`FlexDBProvider`, import from `@arctics/flex-db-react` directly — those are
client-side primitives and live in that package.

See the [flex-db-react documentation](https://jsr.io/@arctics/flex-db-react) for
the full CRUD, bulk, list, search, and hook API.

---

## License

Apache-2.0 — see [LICENSE](./LICENSE).
