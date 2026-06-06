/**
 * # Static Generation Helpers
 *
 * Utilities for using FlexDB data in Next.js static generation — specifically
 * the `generateStaticParams` export that tells Next.js which dynamic route
 * segments to pre-render at build time.
 *
 * ## Usage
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
 * @module
 */

import type { FlexDBClient, NamespacedClient, SearchParams } from "@arctics/flex-db-react";

// ── Types ──────────────────────────────────────────────────────────────────

/** Accepts either a root {@link FlexDBClient} or a {@link NamespacedClient}. */
type AnyFlexClient = FlexDBClient | NamespacedClient<SearchParams>;

/**
 * Options for {@link generateFlexStaticParams}.
 */
export interface GenerateStaticParamsOptions {
  /**
   * The FlexDB namespace to enumerate keys from.
   *
   * Required when passing a root {@link FlexDBClient}.
   * Optional (and overrides the bound namespace) when passing a
   * {@link NamespacedClient}.
   */
  namespace?: string;
  /**
   * The route segment parameter name in the returned objects.
   *
   * For a route file at `app/posts/[slug]/page.tsx` pass `"slug"`.
   * The function returns `[{ slug: "key1" }, { slug: "key2" }, ...]`.
   *
   * @default `"id"`
   */
  paramName?: string;
  /**
   * Number of keys to fetch per page during enumeration.
   *
   * Higher values reduce the number of round-trips at build time.
   * Capped at 1000 by the server.
   *
   * @default 1000
   */
  pageSize?: number;
}

// ── Internal list-all helper ───────────────────────────────────────────────

async function listAllKeys(
  client: FlexDBClient,
  namespace: string | undefined,
  pageSize: number,
): Promise<string[]> {
  const all: string[] = [];
  let cursor: string | undefined;

  do {
    const result = await client.list({ namespace, limit: pageSize, cursor });
    all.push(...result.keys);
    cursor = result.cursor ?? undefined;
  } while (cursor);

  return all;
}

// ── generateFlexStaticParams ───────────────────────────────────────────────

/**
 * Enumerates all keys in a FlexDB namespace and returns them in the shape
 * expected by Next.js `generateStaticParams`.
 *
 * Pages through the full namespace in batches of `pageSize` (default 1000),
 * so namespaces of any size are handled without loading everything into memory
 * at once.
 *
 * > **Write-buffer note:** Objects written within the last ~60 seconds may not
 * > appear in `list` results. For build-time generation this is rarely relevant,
 * > but be aware that very recently created objects may be skipped.
 *
 * @param client  - A {@link FlexDBClient} or {@link NamespacedClient}.
 * @param options - Namespace, param name, and page size options.
 * @returns A `Promise` that resolves to an array of route param objects, e.g.
 *   `[{ slug: "post-1" }, { slug: "post-2" }]`.
 *
 * @example Dynamic route — all posts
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
 * @example Nested dynamic route — `app/[category]/[id]/page.tsx`
 * ```ts
 * export async function generateStaticParams() {
 *   return generateFlexStaticParams(db, {
 *     namespace: "featured-products",
 *     paramName: "id",
 *   }).then(params =>
 *     params.map(p => ({ category: "featured", id: p.id }))
 *   );
 * }
 * ```
 *
 * @example With a NamespacedClient
 * ```ts
 * const posts = db.namespace("posts");
 *
 * export const generateStaticParams = () =>
 *   generateFlexStaticParams(posts, { paramName: "slug" });
 * ```
 */
export async function generateFlexStaticParams(
  client: AnyFlexClient,
  options: GenerateStaticParamsOptions = {},
): Promise<Record<string, string>[]> {
  const { paramName = "id", pageSize = 1000, namespace } = options;
  const keys = await listAllKeys(client as FlexDBClient, namespace, pageSize);
  return keys.map((key) => ({ [paramName]: key }));
}
