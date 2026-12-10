import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTitle, normalizeAlias } from '../src/parser.js';

// Sample titles in the shapes leagues commonly use. Replace with real ones as you collect them.
const cases = [
  ['FlipTop - Lhipkram vs Sur Henyo', [['Lhipkram'], ['Sur Henyo']], '1v1'],
  ['FlipTop - Emcee One vs. Emcee Two (Ahon 15)', [['Emcee One'], ['Emcee Two']], '1v1'],
  ['Motus Battle League - Alpha vs Bravo | Motus 7', [['Alpha'], ['Bravo']], '1v1'],
  ['SUNUGAN: Alpha versus Bravo [Full Battle]', [['Alpha'], ['Bravo']], '1v1'],
  ['FlipTop - Alpha/Bravo vs Charlie/Delta', [['Alpha', 'Bravo'], ['Charlie', 'Delta']], '2v2'],
  ['Alpha & Bravo vs Charlie & Delta - Tag Team Night', [['Alpha', 'Bravo'], ['Charlie', 'Delta']], '2v2'],
  ['Alpha vs Bravo & Charlie', [['Alpha'], ['Bravo', 'Charlie']], 'other'],
];

for (const [title, sides, format] of cases) {
  test(`parses: ${title}`, () => {
    const r = parseTitle(title);
    assert.equal(r.status, 'parsed');
    assert.deepEqual(r.sides, sides);
    assert.equal(r.format, format);
  });
}

test('flags trailers and promos as not battles', () => {
  assert.deepEqual(parseTitle('FlipTop Ahon 15 Official Trailer'), { status: 'not_battle' });
  assert.deepEqual(parseTitle('Motus 7 Highlights'), { status: 'not_battle' });
});

test('returns null for titles it cannot read', () => {
  assert.equal(parseTitle('Behind the mic with our host'), null);
  assert.equal(parseTitle(''), null);
});

test('uses a custom pattern when the source has one', () => {
  const pattern = '^Round \\d+: (?<a>.+?) x (?<b>.+)$';
  const r = parseTitle('Round 2: Alpha x Bravo', pattern);
  assert.deepEqual(r.sides, [['Alpha'], ['Bravo']]);
  assert.equal(parseTitle('Alpha vs Bravo', pattern), null);
});

test('normalizes aliases so spelling variants match', () => {
  assert.equal(normalizeAlias('Sur Henyo'), 'surhenyo');
  assert.equal(normalizeAlias('SurHenyo'), 'surhenyo');
  assert.equal(normalizeAlias('Sur-Hényo'), 'surhenyo');
});

// Real FlipTop titles that aren't battles.
test('real FlipTop non-battle titles', () => {
  for (const t of [
    'FlipTop - Bwelta Balentong 13 Video Flyer',
    'FlipTop - Gubat 16 | Anygma Machine',
    'FlipTop Silip - Zoning 19',
    'FlipTop - Isabuhay Tournament 2026',
    'FlipTop - Isabuhay 2025 Roster Reveal',
    'FlipTop Isabuhay 2026 Semis - Sino gusto mong makalaban sa finals?#Poison13 #Keelan',
    'FlipTop Jonas - Apat na Paningin | Abangan sa Second Sight 14 vs Saint Ice, April 26, 2025!',
    'FlipTop - 15th Anniversary Party @ Hexa',
    'FlipTop Sound Check - Pakusganay 9 | Presented by: The Tent @ Azuela Cove, Metro Davao',
  ]) assert.deepEqual(parseTitle(t), { status: 'not_battle' }, t);
});

test('multi-way battles get one emcee per side', () => {
  const r = parseTitle('FlipTop - GL vs 3rdy vs Bagsik vs Keelan vs Atoms');
  assert.deepEqual(r.sides, [['GL'], ['3rdy'], ['Bagsik'], ['Keelan'], ['Atoms']]);
  assert.equal(r.format, 'multi');
});

test('trailing hashtags are not part of a name', () => {
  const r = parseTitle('RYUJIN vs DRAGNIEL  #motus #rapbattle #tryouts #live');
  assert.deepEqual(r.sides, [['RYUJIN'], ['DRAGNIEL']]);
});

test('real Motus titles', () => {
  assert.deepEqual(parseTitle("Motus Battle - D'PROFF vs 7K").sides, [["D'PROFF"], ['7K']]);
  assert.deepEqual(parseTitle('Motus Battle - DEN-O vs KENJIE').sides, [['DEN-O'], ['KENJIE']]);
});

test('real Sunugan titles, including venue suffixes', () => {
  const cases = [
    ['SUNUGAN - POSE & M STAR vs WAYAN & JUAN MAKATA (Dalwang Are Finals)', [['POSE', 'M STAR'], ['WAYAN', 'JUAN MAKATA']]],
    ['Sunugan - Dabid / Kuya Wise vs Pose / M Star ( Dalwang Are )', [['Dabid', 'Kuya Wise'], ['Pose', 'M Star']]],
    ['LESCO vs TANIKALA  -  SUNUGAN', [['LESCO'], ['TANIKALA']]],
    ['AKT vs Tulala  - Sunugan sa Dream Court (June 6, Lipa City Batangas)', [['AKT'], ['Tulala']]],
    ['AKT vs Tulala sa Dream Court', [['AKT'], ['Tulala']]],
    ['CHIVA vs. $hintaro Sunugan sa Barracks (ILOILO CITY)', [['CHIVA'], ['$hintaro']]],
    ['DREI vs. BRAE  Sunugan sa Barracks (Iloilo City)', [['DREI'], ['BRAE']]],
    ['Yelnats vs. Krystian Sunugan sa Barracks (Iloilo City)', [['Yelnats'], ['Krystian']]],
    ['Gerald Bato vs Jeks BSTRD  (Barracks. Iloilo City)', [['Gerald Bato'], ['Jeks BSTRD']]],
  ];
  for (const [title, sides] of cases) assert.deepEqual(parseTitle(title).sides, sides, title);
  assert.deepEqual(parseTitle('Damsa (One Punch Man) warns Maxy Presko'), { status: 'not_battle' });
});

test('more real non-battle titles across leagues', () => {
  for (const t of [
    'FlipTop - Invictus UnggoYan',
    'FlipTop - Pistolero UnggoyYan 3',
    'Alyas - Bassilyo | FlipTop',
    'FlipSides - Khen Magat',
    'Salitang Ugat - Asser | FlipTop',
    'FlipTop Tutok - Bwelta Balentong 11 (Part 2)',
    'FlipTop - Ahon 9, Day 1 Post-Battle Interviews',
    'Smugglaz [LIVE] @ The FlipTop Festival 2020',
    'Sunugan Kalye - PISTOLERO',
    'Sunugan Sa Kumu Season 2 | Damsa',
    'Righteous One WINS! Epic Battle Analysis',
    'FlipTop - 1 on 1 on 1 (3-way) Beatbox Battle',
  ]) assert.deepEqual(parseTitle(t), { status: 'not_battle' }, t);
});

test('Sound Check videos are never battles, even with "vs" in the title', () => {
  for (const t of [
    'FlipTop Sound Check - Alpha vs Bravo',
    'FlipTop Soundcheck: Alpha vs Bravo | Ahon 16',
    'Sound-check - Alpha vs Bravo',
    'FlipTop Sound Check - Pakusganay 9 | Presented by: The Tent @ Azuela Cove, Metro Davao',
  ]) assert.deepEqual(parseTitle(t), { status: 'not_battle' }, t);
  assert.equal(parseTitle('FlipTop - Soundwave vs Checkmate').status, 'parsed'); // names that merely contain the words
});

test('an "@ event" ending is not part of the second name', () => {
  assert.deepEqual(parseTitle('FlipTop - Sixth Threat vs Poison13 @ Isabuhay 2019 Semi-Finals').sides, [['Sixth Threat'], ['Poison13']]);
  assert.deepEqual(parseTitle('FlipTop - Alpha vs Bravo @Isabuhay').sides, [['Alpha'], ['Bravo']]);
  assert.deepEqual(parseTitle('FlipTop - Alpha vs Bravo@Ahon 9').sides, [['Alpha'], ['Bravo']]);
});

test('YouTube Shorts are recognized by length or #shorts', async () => {
  const { isShort } = await import('../src/parser.js');
  const { parseDuration } = await import('../src/youtube.js');
  assert.equal(parseDuration('PT59S'), 59);
  assert.equal(parseDuration('PT2M30S'), 150);
  assert.equal(parseDuration('PT1H2M3S'), 3723);
  assert.equal(isShort({ durationSeconds: 45, title: 'FlipTop - A vs B' }), true);
  assert.equal(isShort({ durationSeconds: 180, title: 'A vs B' }), true); // Shorts can be up to 3 minutes
  assert.equal(isShort({ durationSeconds: 1500, title: 'FlipTop - A vs B' }), false);
  assert.equal(isShort({ durationSeconds: null, title: 'A vs B bars #shorts' }), true);
  assert.equal(isShort({ durationSeconds: null, title: 'FlipTop - A vs B' }), false); // unknown length: not a Short
});
