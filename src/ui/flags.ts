/**
 * Simplified national flags (no coats of arms), all drawn at 3:2 so they line up in a list.
 * Inline SVG because Windows does not render flag emoji. A procedural track gets a chequered flag.
 */
const W = 30;
const H = 20;

const stripes = (colors: string[], vertical = false): string =>
  colors
    .map((fill, i) => {
      const size = (vertical ? W : H) / colors.length;
      return vertical
        ? `<rect x="${i * size}" width="${size + 0.05}" height="${H}" fill="${fill}"/>`
        : `<rect y="${i * size}" width="${W}" height="${size + 0.05}" fill="${fill}"/>`;
    })
    .join('');

const unitedStates = (): string => {
  const stripe = H / 13;
  let out = `<rect width="${W}" height="${H}" fill="#fff"/>`;
  for (let i = 0; i < 13; i += 2) out += `<rect y="${i * stripe}" width="${W}" height="${stripe}" fill="#b22234"/>`;
  return `${out}<rect width="12" height="${stripe * 7}" fill="#3c3b6e"/>`;
};

const chequered = (): string => {
  let out = `<rect width="${W}" height="${H}" fill="#f4f5f0"/>`;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 6; col++) if ((row + col) % 2 === 0) out += `<rect x="${col * 5}" y="${row * 5}" width="5" height="5" fill="#1b1f24"/>`;
  }
  return out;
};

const FLAGS: Record<string, () => string> = {
  BR: () =>
    `<rect width="${W}" height="${H}" fill="#009c3b"/><path d="M15 2.4 27.2 10 15 17.6 2.8 10z" fill="#ffdf00"/>` +
    `<circle cx="15" cy="10" r="4.4" fill="#002776"/><path d="M10.7 9.1q4.6-1.3 8.6 1.6" stroke="#fff" stroke-width=".8" fill="none"/>`,
  IT: () => stripes(['#009246', '#fff', '#ce2b37'], true),
  BE: () => stripes(['#1b1b1b', '#fdda24', '#ef3340'], true),
  GB: () =>
    `<rect width="${W}" height="${H}" fill="#012169"/><path d="M0 0 30 20M30 0 0 20" stroke="#fff" stroke-width="4"/>` +
    `<path d="M0 0 30 20M30 0 0 20" stroke="#c8102e" stroke-width="1.3"/><path d="M15 0v20M0 10h30" stroke="#fff" stroke-width="6"/>` +
    `<path d="M15 0v20M0 10h30" stroke="#c8102e" stroke-width="3.4"/>`,
  MC: () => stripes(['#ce1126', '#fff']),
  AT: () => stripes(['#c8102e', '#fff', '#c8102e']),
  NL: () => stripes(['#ae1c28', '#fff', '#21468b']),
  US: unitedStates,
  ES: () => stripes(['#aa151b', '#f1bf00', '#f1bf00', '#aa151b']),
  HU: () => stripes(['#ce2939', '#fff', '#477050']),
  BH: () =>
    `<rect width="${W}" height="${H}" fill="#ce1126"/>` +
    `<path d="M0 0h7.5l3.5 2-3.5 2 3.5 2-3.5 2 3.5 2-3.5 2 3.5 2-3.5 2 3.5 2-3.5 2H0z" fill="#fff"/>`,
};

/** An `<svg>` element for a country (ISO 3166-1 alpha-2), or a chequered flag. */
export function flag(countryCode: string | undefined, label: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'flag');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  svg.innerHTML = (FLAGS[countryCode ?? ''] ?? chequered)();
  return svg;
}
