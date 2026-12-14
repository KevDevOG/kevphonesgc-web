import {
  assessSkippedItems,
  buildMetaFeedItems,
  decideFeed,
  serializeMetaFeedCsv,
} from '@/lib/meta-feed/meta-catalog-feed'
import { checkFeedAuth, FEED_AUTH_REALM, resolveFeedAuthConfig } from '@/lib/meta-feed/feed-auth'
import { getMetaFeedSourceData, MetaFeedSourceError } from '@/lib/meta-feed/get-meta-feed-data'

// The feed must always reflect the live inventory: no static rendering,
// no data cache, no CDN cache (see also the Cache-Control header below).
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const runtime = 'nodejs'

const DEFAULT_SITE_URL = 'https://kevphones.es'

const BASE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow',
}

function resolveSiteUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (configured) {
    try {
      const url = new URL(configured)
      if (url.protocol === 'https:') return url.origin
    } catch {
      // Fall through to the production domain.
    }
  }
  return DEFAULT_SITE_URL
}

/**
 * Errors are answered with 503 and NO csv body. A failed fetch is reported by
 * Meta as an upload error, whereas an empty or truncated file processed by a
 * "Replace" schedule deletes products. The reason is a fixed code, never data.
 */
function unavailable(reason: string): Response {
  return new Response(`Meta feed temporarily unavailable (${reason}).\n`, {
    status: 503,
    headers: { ...BASE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '900' },
  })
}

/**
 * GET /api/feeds/meta
 *
 * CSV data feed for Meta Commerce Manager (catalogue "KevPhones GC · Stock").
 * Mandatory HTTP Basic auth: META_FEED_USERNAME and META_FEED_PASSWORD must be
 * set (otherwise 503, fail closed) and entered in the scheduled feed.
 * See docs/META-CATALOG-FEED.md.
 */
export async function GET(request: Request): Promise<Response> {
  const authConfig = resolveFeedAuthConfig(process.env.META_FEED_USERNAME, process.env.META_FEED_PASSWORD)
  const auth = checkFeedAuth(authConfig, request.headers.get('authorization'))
  if (auth === 'misconfigured') {
    console.error('[Meta feed] Basic auth is mandatory: set META_FEED_USERNAME (without ":") and META_FEED_PASSWORD (at least 16 characters). Refusing to serve the feed.')
    return unavailable('auth_config')
  }
  if (auth === 'unauthorized') {
    return new Response('Unauthorized\n', {
      status: 401,
      headers: {
        ...BASE_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'WWW-Authenticate': `Basic realm="${FEED_AUTH_REALM}", charset="UTF-8"`,
      },
    })
  }

  let source
  try {
    source = await getMetaFeedSourceData()
  } catch (error) {
    const stage = error instanceof MetaFeedSourceError ? error.stage : 'unknown'
    console.error('[Meta feed] A source query failed, refusing to serve a possibly incomplete feed. Stage:', stage)
    return unavailable('source')
  }

  const decision = decideFeed({
    publicRowCount: source.inStock.length,
    verifiedAvailableCount: source.verifiedAvailableCount,
  })
  if (!decision.serve) {
    console.error('[Meta feed] Refusing to serve feed:', decision.reason, {
      publicRows: source.inStock.length,
      verifiedAvailable: source.verifiedAvailableCount,
    })
    return unavailable(decision.reason)
  }

  const { items, skipped } = buildMetaFeedItems(
    source.inStock,
    source.images,
    { siteUrl: resolveSiteUrl() },
    source.outOfStock
  )

  if (skipped.length > 0) {
    console.warn('[Meta feed] Skipped devices:', skipped.map(skip => `${skip.id}:${skip.availability}:${skip.reason}`).join(', '))
  }

  const skipDecision = assessSkippedItems(source.inStock.length, skipped)
  if (!skipDecision.serve) {
    console.error('[Meta feed] Refusing to serve feed: too many available units would be removed from Meta.', {
      skippedInStock: skipDecision.skippedInStock,
      limit: skipDecision.limit,
      publicRows: source.inStock.length,
    })
    return unavailable(skipDecision.reason)
  }

  const inStockCount = items.filter(item => item.availability === 'in stock').length

  return new Response(serializeMetaFeedCsv(items), {
    status: 200,
    headers: {
      ...BASE_HEADERS,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'inline; filename="kevphones-meta-catalog.csv"',
      'X-Feed-Items': String(items.length),
      'X-Feed-In-Stock': String(inStockCount),
      'X-Feed-Out-Of-Stock': String(items.length - inStockCount),
      'X-Feed-Skipped': String(skipped.length),
      'X-Feed-Empty-Inventory': decision.emptyInventory ? 'true' : 'false',
    },
  })
}
