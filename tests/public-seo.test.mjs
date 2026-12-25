// Tests for the metadata and structured data of the public pages.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  PUBLIC_PAGES,
  SITE_URL,
  buildBreadcrumbJsonLd,
  buildProfilesJsonLd,
  buildPublicMetadata,
  serializeJsonLd,
  siteJsonLd,
} from '../src/lib/seo/public-seo.ts'

const pages = Object.values(PUBLIC_PAGES)

describe('public metadata', () => {
  test('every page has its own title, description and path', () => {
    for (const key of ['title', 'description', 'path']) {
      assert.equal(new Set(pages.map(page => page[key])).size, pages.length, key)
    }
  })

  test('titles carry the brand exactly once and fit in a search result', () => {
    for (const page of pages) {
      const title = buildPublicMetadata(page).title.absolute
      assert.equal(title.split('KevPhonesGC').length - 1, 1, title)
      assert.ok(title.length <= 65, `${title.length}: ${title}`)
      assert.ok(page.description.length >= 100 && page.description.length <= 160, `${page.description.length}: ${page.path}`)
    }
  })

  test('canonical, Open Graph and Twitter describe the same page', () => {
    for (const page of pages) {
      const meta = buildPublicMetadata(page)
      assert.equal(meta.alternates.canonical, page.path)
      assert.equal(meta.openGraph.url, `${SITE_URL}${page.path}`)
      assert.equal(meta.openGraph.title, meta.title.absolute)
      assert.equal(meta.twitter.title, meta.title.absolute)
      assert.equal(meta.openGraph.description, page.description)
      assert.equal(meta.twitter.description, page.description)
    }
  })

  test('public paths have no parameters and never point to private areas', () => {
    for (const { path } of pages) assert.match(path, /^\/(?!admin|api)[a-z/]*$/)
  })
})

describe('structured data', () => {
  test('does not claim a physical shop, opening hours, ratings or a street address', () => {
    const json = JSON.stringify(siteJsonLd)
    assert.doesNotMatch(json, /LocalBusiness|Store"|openingHours|aggregateRating|address|telephone|email/)
  })

  test('a value cannot close the script tag', () => {
    const json = serializeJsonLd({ name: '</script><script>alert(1)</script>' })
    assert.ok(!json.includes('<'))
    assert.equal(JSON.parse(json).name, '</script><script>alert(1)</script>')
  })

  test('profiles keep only configured https links', () => {
    assert.equal(buildProfilesJsonLd([null, '', 'javascript:alert(1)']), null)
    assert.deepEqual(buildProfilesJsonLd([null, 'https://example.com/a']).sameAs, ['https://example.com/a'])
  })

  test('breadcrumbs are numbered and absolute', () => {
    const { itemListElement } = buildBreadcrumbJsonLd([{ name: 'Inicio', path: '/' }, { name: 'Stock', path: '/stock' }])
    assert.deepEqual(itemListElement.map(item => [item.position, item.item]), [[1, `${SITE_URL}/`], [2, `${SITE_URL}/stock`]])
  })
})
