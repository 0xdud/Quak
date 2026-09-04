import type { Item, MarketId, RawItem } from '@bvb/shared';
import type { Pool } from 'pg';
import type { ItemRepository } from '../../core/ports';

interface ItemRow {
  id: string;
  source_id: string;
  market_code: string;
  url: string;
  title: string;
  body: string;
  published_at: Date;
  fetched_at: Date;
}

function toItem(row: ItemRow): Item {
  return {
    id: row.id,
    source: row.source_id,
    url: row.url,
    title: row.title,
    body: row.body,
    publishedAt: row.published_at,
    fetchedAt: row.fetched_at,
  };
}

const SELECT_COLUMNS = 'id, source_id, market_code, url, title, body, published_at, fetched_at';

export class PostgresItemRepository implements ItemRepository {
  constructor(private readonly db: Pool) {}

  /**
   * One `INSERT ... ON CONFLICT (url) DO NOTHING` per item rather than a
   * single multi-row statement: `RETURNING` on a no-op conflict yields no row
   * for that item specifically, which is exactly the "genuinely new" filter
   * the port promises. A batched `unnest()` insert would need a second query
   * to tell which URLs were already present.
   */
  async insertNew(items: RawItem[], marketCode: MarketId): Promise<Item[]> {
    const inserted: Item[] = [];
    for (const item of items) {
      const { rows } = await this.db.query<ItemRow>(
        `INSERT INTO raw_items (source_id, market_code, url, title, body, published_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (url) DO NOTHING
         RETURNING ${SELECT_COLUMNS}`,
        [item.source, marketCode, item.url, item.title, item.body, item.publishedAt],
      );
      if (rows[0]) inserted.push(toItem(rows[0]));
    }
    return inserted;
  }

  async purgeStaleBodies(hours: number): Promise<number> {
    const { rowCount } = await this.db.query(
      `UPDATE raw_items SET body = '' WHERE body <> '' AND fetched_at < now() - make_interval(hours => $1)`,
      [hours],
    );
    return rowCount ?? 0;
  }

  async filterUnseenUrls(urls: string[]): Promise<Set<string>> {
    if (urls.length === 0) return new Set();
    const { rows } = await this.db.query<{ url: string }>('SELECT url FROM raw_items WHERE url = ANY($1)', [urls]);
    const seen = new Set(rows.map((row) => row.url));
    return new Set(urls.filter((url) => !seen.has(url)));
  }

  /**
   * Checked in SQL against the `title_norm` trigram index rather than pulling
   * candidate titles into JS — see the port doc for why a second similarity
   * implementation in JS would be the DRY violation the plan warns about.
   */
  async hasSimilarTitle(marketCode: MarketId, title: string, hours: number): Promise<boolean> {
    const { rows } = await this.db.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM raw_items
         WHERE market_code = $1
           AND fetched_at > now() - make_interval(hours => $2)
           AND similarity(title_norm, immutable_unaccent(lower($3))) > 0.6
       ) AS exists`,
      [marketCode, hours, title],
    );
    return rows[0].exists;
  }

  async findById(id: string): Promise<Item | null> {
    const { rows } = await this.db.query<ItemRow>(`SELECT ${SELECT_COLUMNS} FROM raw_items WHERE id = $1`, [id]);
    return rows[0] ? toItem(rows[0]) : null;
  }
}
