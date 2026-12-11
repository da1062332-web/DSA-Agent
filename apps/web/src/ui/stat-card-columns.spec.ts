// apps/web/src/ui/stat-card-columns.spec.ts
// StatCardGrid columns are spans out of 12, not a number of columns: xs 1 made each card one twelfth of a phone screen wide,
// so nothing on it could be read. On a phone a card takes at least half the row.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('..', import.meta.url));
const pages = (readdirSync(src, { recursive: true }) as string[]).filter(
  (file) => file.endsWith('.tsx') && !file.endsWith('.spec.tsx'),
);

describe('StatCardGrid columns', () => {
  it('TEST-UI-CARDS-001 no page gives a card less than half the row on a narrow screen', () => {
    const narrow = pages.flatMap((file) =>
      [...readFileSync(join(src, file), 'utf8').matchAll(/<StatCardGrid columns=\{\{\s*xs:\s*([\d.]+)/g)]
        .filter((match) => Number(match[1]) < 6)
        .map((match) => `${file.replaceAll('\\', '/')} xs ${match[1]}`),
    );
    expect(narrow).toEqual([]);
  });
});
