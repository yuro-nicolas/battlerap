import { runCollector } from '../src/collector.js';
import { pool } from '../src/db.js';

console.log('Collecting… (a first run on a big channel takes a few minutes)');
try {
  const { results, refreshed } = await runCollector({
    onProgress: ({ source, newVideos }) => console.log(`  ${source}: ${newVideos} saved so far…`),
  });
  for (const r of results) {
    if (r.error) console.error(`✗ ${r.source}: ${r.error}`);
    else console.log(`✓ ${r.source}: ${r.newVideos} new, ${r.parsed} parsed, ${r.approved} approved${r.skipped ? `, ${r.skipped} left for review` : ''}`);
  }
  console.log(`Stats refreshed for ${refreshed} videos.`);
  if (results.some((r) => r.error)) process.exitCode = 1;
} finally {
  await pool.end();
}
