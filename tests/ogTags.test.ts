import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ogTags } from '../scripts/ogTags';

const site = 'https://exemplo.test/darwin-gp/';

describe('link preview tags', () => {
  it('always gives title, description and a large card', () => {
    // The preview must say what the page itself says: its description is read back from index.html.
    const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const description = /<meta\s+name="description"\s+content="([^"]*)"/.exec(page)?.[1];
    assert.ok(description, 'index.html has a description');
    for (const tags of [ogTags(undefined), ogTags(site)]) {
      assert.match(tags, /<meta property="og:title" content="Darwin GP">/);
      assert.ok(tags.includes(`<meta property="og:description" content="${description}">`));
      assert.match(tags, /<meta property="og:type" content="website">/);
      assert.match(tags, /<meta property="og:locale" content="pt_BR">/);
      assert.match(tags, /<meta name="twitter:card" content="summary_large_image">/);
    }
  });

  it('adds the absolute image and address only when the site address is known', () => {
    const known = ogTags(site);
    assert.ok(known.includes('<meta property="og:image" content="https://exemplo.test/darwin-gp/og.jpg">'));
    assert.ok(known.includes('<meta property="og:url" content="https://exemplo.test/darwin-gp/">'));
    assert.ok(known.includes('<meta property="og:image:width" content="1200">'));
    assert.ok(known.includes('<meta property="og:image:height" content="630">'));
    assert.match(known, /<meta property="og:image:alt" content="[^"]+">/);

    const unknown = ogTags(undefined);
    assert.doesNotMatch(unknown, /og:image/);
    assert.doesNotMatch(unknown, /og:url/);
  });

  it('refuses an address without the final slash or the scheme', () => {
    for (const address of ['https://exemplo.test/darwin-gp', 'exemplo.test/', '']) {
      assert.throws(() => ogTags(address), /SITE_URL/);
    }
  });

  it('escapes quotes and angle brackets', () => {
    const tags = ogTags('https://exemplo.test/a"b<c>&d/');
    assert.ok(tags.includes('content="https://exemplo.test/a&quot;b&lt;c&gt;&amp;d/og.jpg"'));
    assert.doesNotMatch(tags, /a"b|<c>|&d/);
  });
});
