#!/usr/bin/env node
// Review moderation for the team. Lists recent reviews (with their public ids) and deletes one.
//
//   npm run moderate                               # 30 newest reviews in the served dataset
//   npm run moderate -- list --search "spam" --limit 100
//   npm run moderate -- list --comments            # only reviews that have a comment
//   npm run moderate -- delete <reviewId>          # delete one review (stars and comment)
//   npm run moderate -- clear-comment <reviewId>   # keep the stars, remove the comment
//   --dataset <name>  (default BEEPATH_DATASET or sample)
//
// Uses the same database as the app: TURSO_DATABASE_URL / TURSO_AUTH_TOKEN, or .data/beepath.db.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createClient } from '@libsql/client';
import { applySchema } from '../lib/schema.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dataset: { type: 'string' },
    search: { type: 'string' },
    limit: { type: 'string', default: '30' },
    comments: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' },
  },
});
const [command = 'list', reviewId] = positionals;
if (values.help || !['list', 'delete', 'clear-comment'].includes(command)) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(values.help ? 0 : 1);
}

const dataset = values.dataset || process.env.BEEPATH_DATASET || 'sample';
let url = process.env.TURSO_DATABASE_URL;
if (!url) {
  fs.mkdirSync(path.join(root, '.data'), { recursive: true });
  url = `file:${path.join(root, '.data', 'beepath.db')}`;
}
const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || undefined });

try {
  await applySchema(db);
  if (command === 'list') {
    const where = ['r.dataset = ?'];
    const args = [dataset];
    if (values.comments) where.push("r.comment IS NOT NULL AND r.comment <> ''");
    if (values.search) { where.push('r.comment LIKE ?'); args.push(`%${values.search}%`); }
    const rows = (await db.execute({
      sql: `SELECT r.id, r.stars, r.comment, r.updated_at, c.title FROM reviews r
            LEFT JOIN certificates c ON c.dataset = r.dataset AND c.id = r.certificate_id
            WHERE ${where.join(' AND ')} ORDER BY r.updated_at DESC LIMIT ?`,
      args: [...args, Math.max(1, Number(values.limit) || 30)],
    })).rows;
    if (!rows.length) console.log(`No reviews found in "${dataset}".`);
    for (const r of rows) {
      console.log(`${r.id}  ${'★'.repeat(Number(r.stars))}${'☆'.repeat(5 - Number(r.stars))}  ${String(r.updated_at).slice(0, 10)}  ${r.title ?? '(certificate no longer in dataset)'}`);
      if (r.comment) console.log(`    "${String(r.comment).replace(/\s+/g, ' ')}"`);
    }
  } else {
    if (!reviewId || !/^[a-f0-9]{6,32}$/i.test(reviewId)) throw new Error('Give the review id shown by "list".');
    const sql = command === 'delete'
      ? 'DELETE FROM reviews WHERE dataset = ? AND id = ?'
      : 'UPDATE reviews SET comment = NULL WHERE dataset = ? AND id = ?';
    const r = await db.execute({ sql, args: [dataset, reviewId] });
    if (!r.rowsAffected) throw new Error(`No review ${reviewId} in "${dataset}".`);
    console.log(command === 'delete' ? `Deleted review ${reviewId}.` : `Removed the comment from review ${reviewId} (stars kept).`);
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  db.close();
}
