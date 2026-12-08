/**
 * The link preview: the meta tags a shared link is drawn from, put into index.html at build time
 * (see `ogPreview` in vite.config.ts).
 *
 * The preview image has to be an absolute URL, and a build made with `base: './'` does not know where
 * it will be served. So the image, and the page's own address, appear only when the deploy workflow
 * passes the site's address in `SITE_URL`; a build without it still gets the title and description.
 */

const TITLE = 'Darwin GP';
// Same text as the page's <meta name="description">: tests/ogTags.test.ts reads it back from index.html.
const DESCRIPTION =
  'Darwin GP: carros de Fórmula 1 com física real aprendem a pilotar em circuitos reais por seleção natural, em 3D, no navegador.';
// public/og.jpg; the alt describes that picture, so it changes with it.
const IMAGE = {
  file: 'og.jpg',
  width: 1200,
  height: 630,
  alt: 'Um carro de Fórmula 1 em 3D numa curva, com os raios dos sensores que a rede neural usa para pilotar.',
};

const escapeAttr = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** One tag per line. `siteUrl` is the published page's address, scheme included, ending in `/`. */
export function ogTags(siteUrl: string | undefined): string {
  // A wrong address would only show as a broken preview, long after the deploy: fail the build instead.
  if (siteUrl !== undefined && !/^https?:\/\/\S+\/$/.test(siteUrl)) {
    throw new Error(`SITE_URL must be an absolute http(s) address ending in "/", got "${siteUrl}"`);
  }
  const property = (name: string, content: string | number) =>
    `<meta property="${name}" content="${escapeAttr(String(content))}">`;
  const tags = [
    property('og:title', TITLE),
    property('og:description', DESCRIPTION),
    property('og:type', 'website'),
    property('og:locale', 'pt_BR'),
    `<meta name="twitter:card" content="summary_large_image">`,
  ];
  if (siteUrl !== undefined) {
    tags.push(
      property('og:url', siteUrl),
      property('og:image', siteUrl + IMAGE.file),
      property('og:image:width', IMAGE.width),
      property('og:image:height', IMAGE.height),
      property('og:image:alt', IMAGE.alt),
    );
  }
  return tags.join('\n');
}
