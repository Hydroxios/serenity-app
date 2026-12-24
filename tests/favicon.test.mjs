import test from 'node:test'
import assert from 'node:assert/strict'
import { favicon, clearFavicons, extractIconLinks } from '../main/services/favicon.ts'

const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
const icoBytes = new Uint8Array([0x00, 0x00, 0x01, 0x00, 0x01, 0x00])
const svgMarkup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>'

test('favicons use only the site origin and share a request until lock', async t => {
  clearFavicons()
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'manual')
    return new Response('test', { headers: { 'Content-Type': 'image/png' } })
  })
  const results = await Promise.all([favicon('https://example.test/login?token=private#abc'), favicon('example.test')])
  assert.deepEqual(results, Array(2).fill('data:image/png;base64,dGVzdA=='))
  assert.deepEqual(calls, ['https://example.test/favicon.ico'])
  clearFavicons()
  await favicon('example.test')
  assert.equal(calls.length, 2)
})

test('follows safe redirects and blocks downgrades, SSRF pivots, and redirect loops', async t => {
  clearFavicons()
  const routes = new Map([
    ['https://redir.test/favicon.ico', () => new Response(null, { status: 301, headers: { Location: 'https://cdn.redir.test/assets/icon.png' } })],
    ['https://cdn.redir.test/assets/icon.png', () => new Response(pngBytes, { headers: { 'Content-Type': 'image/png' } })],
    ['https://downgrade.test/favicon.ico', () => new Response(null, { status: 302, headers: { Location: 'http://downgrade.test/favicon.ico' } })],
    ['https://ssrf-v4.test/favicon.ico', () => new Response(null, { status: 302, headers: { Location: 'https://127.0.0.1/secret.png' } })],
    ['https://ssrf-lan.test/favicon.ico', () => new Response(null, { status: 302, headers: { Location: 'https://192.168.1.10/icon.png' } })],
    ['https://ssrf-v6.test/favicon.ico', () => new Response(null, { status: 302, headers: { Location: 'https://[::1]/icon.png' } })],
    ['https://loop.test/favicon.ico', () => new Response(null, { status: 302, headers: { Location: '/favicon.ico' } })],
  ])
  const seen = []
  t.mock.method(globalThis, 'fetch', async url => {
    seen.push(url)
    const handler = routes.get(url)
    return handler ? handler() : new Response(null, { status: 404 })
  })

  assert.equal(
    await favicon('https://redir.test/account'),
    'data:image/png;base64,' + Buffer.from(pngBytes).toString('base64')
  )
  assert.equal(await favicon('https://downgrade.test'), null)
  assert.equal(await favicon('https://ssrf-v4.test'), null)
  assert.equal(await favicon('https://ssrf-lan.test'), null)
  assert.equal(await favicon('https://ssrf-v6.test'), null)
  assert.equal(await favicon('https://loop.test'), null)

  assert.equal(seen.some(url => url.startsWith('http://downgrade.test')), false)
  assert.equal(seen.some(url => url.includes('127.0.0.1') || url.includes('192.168.1.10') || url.includes('[::1]')), false)
})

test('discovers best icon from homepage HTML links and inline data URIs', async t => {
  clearFavicons()
  const html = `<!doctype html><html><head>
    <link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
    <link rel="icon" type="image/png" sizes="16x16" href="/small.png">
    <link rel="icon" type="image/svg+xml" href="/brand/mark.svg?v=2&amp;theme=dark">
    <link rel="icon" href="http://insecure.example/icon.png">
    <link rel="icon" href="https://10.0.0.5/private.png">
  </head><body></body></html>`

  const links = extractIconLinks(html, 'https://modern.test/')
  assert.deepEqual(links, [
    'https://modern.test/brand/mark.svg?v=2&theme=dark',
    'https://modern.test/apple.png',
    'https://modern.test/small.png',
  ])

  const inlineSvg = 'data:image/svg+xml,' + encodeURIComponent(svgMarkup)
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === 'https://modern.test/') return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    if (url === 'https://modern.test/brand/mark.svg?v=2&theme=dark') return new Response(svgMarkup, { headers: { 'Content-Type': 'image/svg+xml' } })
    if (url === 'https://inline.test/') {
      return new Response(`<head><link rel="icon" href="${inlineSvg}"></head>`, { headers: { 'Content-Type': 'text/html' } })
    }
    if (url === 'https://inline-bad.test/') {
      return new Response('<head><link rel="icon" href="data:image/svg+xml,<html>bad</html>"></head>', { headers: { 'Content-Type': 'text/html' } })
    }
    return new Response(null, { status: 404 })
  })

  assert.equal(
    await favicon('https://modern.test/dashboard/settings'),
    'data:image/svg+xml;base64,' + Buffer.from(svgMarkup).toString('base64')
  )
  assert.equal(
    await favicon('https://inline.test/login'),
    'data:image/svg+xml;base64,' + Buffer.from(svgMarkup).toString('base64')
  )
  assert.equal(await favicon('https://inline-bad.test'), null)
})

test('falls back to root static icons, redirected www origin, and sniffs octet-stream', async t => {
  clearFavicons()
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === 'https://static-svg.test/favicon.svg') return new Response(svgMarkup, { headers: { 'Content-Type': 'application/octet-stream' } })
    if (url === 'https://static-png.test/favicon.png') return new Response(pngBytes, { headers: { 'Content-Type': 'application/octet-stream' } })
    if (url === 'https://www-redir.test/') return new Response(null, { status: 301, headers: { Location: 'https://www.www-redir.test/' } })
    if (url === 'https://www.www-redir.test/') return new Response('<html><head></head></html>', { headers: { 'Content-Type': 'text/html' } })
    if (url === 'https://www.www-redir.test/favicon.ico') return new Response(icoBytes, { headers: { 'Content-Type': 'application/octet-stream' } })
    return new Response(null, { status: 404 })
  })

  assert.equal(
    await favicon('static-svg.test'),
    'data:image/svg+xml;base64,' + Buffer.from(svgMarkup).toString('base64')
  )
  assert.equal(
    await favicon('static-png.test'),
    'data:image/png;base64,' + Buffer.from(pngBytes).toString('base64')
  )
  assert.equal(
    await favicon('www-redir.test'),
    'data:image/x-icon;base64,' + Buffer.from(icoBytes).toString('base64')
  )
})

test('missing, invalid, disguised HTML, or oversized icons fall back without exposing credentials', async t => {
  clearFavicons()
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    if (url === 'https://html.test/favicon.ico') return new Response('<html>not an icon</html>', { headers: { 'Content-Type': 'text/html' } })
    if (url === 'https://disguised.test/favicon.ico') return new Response('<!DOCTYPE html><html>404</html>', { headers: { 'Content-Type': 'image/x-icon' } })
    if (url === 'https://octet-text.test/favicon.ico') return new Response('not an image at all', { headers: { 'Content-Type': 'application/octet-stream' } })
    if (url === 'https://large.test/favicon.ico') return new Response(new Uint8Array(262145), { headers: { 'Content-Type': 'image/png' } })
    return new Response(null, { status: 404 })
  })
  for (const url of ['file:///tmp/site', 'https://user:pass@example.test', 'invalid url', '']) {
    assert.equal(await favicon(url), null)
  }
  assert.equal(fetch.mock.callCount(), 0)
  for (const name of ['missing', 'html', 'disguised', 'octet-text', 'large']) {
    assert.equal(await favicon(name + '.test'), null)
  }
})
