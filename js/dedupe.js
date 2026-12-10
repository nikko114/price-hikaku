// 同じお店が2つ登録されていそうな組み合わせを探す（DOM に触らない純粋関数）
import { normalizeText } from './search.js';

const key = (name) => normalizeText(name).replace(/[\s\-‐－ー・]/g, '');

// 名前（空白・記号・全角半角・カナかなの違いを無視）が同じか、OSM の ID が同じお店
export function findDuplicateStores(stores) {
  const pairs = [];
  for (let i = 0; i < stores.length; i += 1) {
    for (let j = i + 1; j < stores.length; j += 1) {
      const a = stores[i];
      const b = stores[j];
      if (key(a.name) === key(b.name) || (a.osmId && a.osmId === b.osmId)) pairs.push([a, b]);
    }
  }
  return pairs;
}
