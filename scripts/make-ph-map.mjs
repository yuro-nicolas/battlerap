// Regenerates web/src/site/phMap.js. Run once in a scratch folder with: npm i world-atlas@2 topojson-client@3
// then: node scripts/make-ph-map.mjs <that folder> web/src/site/phMap.js
// Builds a light SVG outline of the Philippines from Natural Earth (public domain) via world-atlas.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const [, , geoDir, out, res = '10m'] = process.argv;
const require = createRequire(`${geoDir}/`);
const { feature } = require('topojson-client');
const topo = JSON.parse(readFileSync(`${geoDir}/node_modules/world-atlas/countries-${res}.json`, 'utf8'));
const ph = feature(topo, topo.objects.countries).features.find((f) => f.id === '608');

// Equirectangular, scaled for the Philippines' latitude, so the browser can place towns with the same formula.
const LNG0 = 116.8, LAT0 = 21.2, K = 60, COS = Math.cos((12 * Math.PI) / 180);
const px = ([lng, lat]) => [(lng - LNG0) * K * COS, (LAT0 - lat) * K];

const polys = ph.geometry.type === 'Polygon' ? [ph.geometry.coordinates] : ph.geometry.coordinates;
let d = '';
let kept = 0, points = 0;
for (const poly of polys) {
  const ring = poly[0].map(px);
  // Area in px² (shoelace); drop specks smaller than ~0.6 px².
  let area = 0;
  for (let i = 0; i < ring.length; i += 1) { const [x1, y1] = ring[i]; const [x2, y2] = ring[(i + 1) % ring.length]; area += x1 * y2 - x2 * y1; }
  if (Math.abs(area / 2) < 0.6) continue;
  // Keep points at least 0.7 px apart.
  const pts = [ring[0]];
  for (const p of ring.slice(1)) { const q = pts.at(-1); if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= 0.7) pts.push(p); }
  if (pts.length < 3) continue;
  kept += 1; points += pts.length;
  d += `M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
}
const W = Math.ceil((127.0 - LNG0) * K * COS), H = Math.ceil((LAT0 - 4.4) * K);
writeFileSync(out, `// Outline of the Philippines, generated from Natural Earth (public domain) through world-atlas.
// project() places a latitude/longitude on the same drawing.
export const WIDTH = ${W};
export const HEIGHT = ${H};
const LNG0 = ${LNG0}, LAT0 = ${LAT0}, K = ${K}, COS = ${COS};
export const project = (lat, lng) => [(lng - LNG0) * K * COS, (LAT0 - lat) * K];
export const OUTLINE = '${d}';
`);
console.log({ kept, points, bytes: d.length, W, H });
