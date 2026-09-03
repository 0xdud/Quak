import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FetchError, PermanentError } from '../../core/errors';
import { HttpFetcher } from './http-fetcher';
import { startServer } from './test-support';

const UA = 'test-agent/1.0';

test('HttpFetcher: 200 returns body, etag, and last-modified', async () => {
  const server = await startServer((_req, res) => {
    res.setHeader('etag', '"abc123"');
    res.setHeader('last-modified', 'Wed, 21 Oct 2026 07:28:00 GMT');
    res.end('hello world');
  });
  try {
    const result = await new HttpFetcher(UA).fetch({ url: server.url, sourceId: 'test' });
    assert.equal(result.status, 200);
    assert.equal(result.body, 'hello world');
    assert.equal(result.etag, '"abc123"');
    assert.equal(result.lastModified, 'Wed, 21 Oct 2026 07:28:00 GMT');
    assert.equal(result.notModified, false);
  } finally {
    await server.close();
  }
});

test('HttpFetcher: sends If-None-Match and interprets a 304 as notModified with no body', async () => {
  const server = await startServer((req, res) => {
    if (req.headers['if-none-match'] === '"abc123"') {
      res.statusCode = 304;
      res.end();
      return;
    }
    res.setHeader('etag', '"abc123"');
    res.end('content');
  });
  try {
    const result = await new HttpFetcher(UA).fetch({ url: server.url, sourceId: 'test', etag: '"abc123"' });
    assert.equal(result.status, 304);
    assert.equal(result.notModified, true);
    assert.equal(result.body, '');
  } finally {
    await server.close();
  }
});

test('HttpFetcher: sends If-Modified-Since when given a lastModified value', async () => {
  const server = await startServer((req, res) => {
    assert.equal(req.headers['if-modified-since'], 'Wed, 21 Oct 2026 07:28:00 GMT');
    res.statusCode = 304;
    res.end();
  });
  try {
    await new HttpFetcher(UA).fetch({
      url: server.url,
      sourceId: 'test',
      lastModified: 'Wed, 21 Oct 2026 07:28:00 GMT',
    });
  } finally {
    await server.close();
  }
});

test('HttpFetcher: follows redirects instead of returning an empty 3xx body', async () => {
  const server = await startServer((req, res) => {
    if (req.url === '/old') {
      res.statusCode = 301;
      res.setHeader('location', '/new');
      res.end();
      return;
    }
    res.end('the real content');
  });
  try {
    const result = await new HttpFetcher(UA).fetch({ url: `${server.url}/old`, sourceId: 'test' });
    assert.equal(result.status, 200);
    assert.equal(result.body, 'the real content');
  } finally {
    await server.close();
  }
});

test('HttpFetcher: decodes a non-UTF-8 body declared only in the XML prolog, not Content-Type', async () => {
  // Byte 0xAA is "Ş" (U+015E, S-cedilla) under iso-8859-2 — how Romanian Ș
  // actually comes encoded in bursa.ro's real feeds. undici's default
  // .text() would decode this byte as UTF-8 (mangling it) since Content-Type
  // here carries no charset param, exactly like those real feeds.
  const server = await startServer((_req, res) => {
    res.setHeader('content-type', 'application/xml');
    const prolog = Buffer.from('<?xml version="1.0" encoding="iso-8859-2"?><rss><channel><title>', 'ascii');
    const body = Buffer.concat([prolog, Buffer.from([0xaa]), Buffer.from('eful</title></channel></rss>', 'ascii')]);
    res.end(body);
  });
  try {
    const result = await new HttpFetcher(UA).fetch({ url: server.url, sourceId: 'test' });
    assert.ok(result.body.includes('Şeful'), `expected "Şeful" in decoded body, got: ${result.body}`);
  } finally {
    await server.close();
  }
});

test('HttpFetcher: 404 is a PermanentError — never worth retrying', async () => {
  const server = await startServer((_req, res) => {
    res.statusCode = 404;
    res.end('not found');
  });
  try {
    await assert.rejects(() => new HttpFetcher(UA).fetch({ url: server.url, sourceId: 'test' }), PermanentError);
  } finally {
    await server.close();
  }
});

test('HttpFetcher: 500 is a FetchError (transient) — worth retrying', async () => {
  const server = await startServer((_req, res) => {
    res.statusCode = 500;
    res.end('boom');
  });
  try {
    await assert.rejects(() => new HttpFetcher(UA).fetch({ url: server.url, sourceId: 'test' }), FetchError);
  } finally {
    await server.close();
  }
});

test('HttpFetcher: connection refused is a FetchError (transient)', async () => {
  await assert.rejects(
    () => new HttpFetcher(UA).fetch({ url: 'http://127.0.0.1:1', sourceId: 'test' }),
    FetchError,
  );
});
