// apps/web/src/a11y-dropdowns.spec.ts
// A dropdown with no accessible name is announced as just "combo box" by a screen reader and cannot be found by its
// label in a test. MUI only names a <Select> when its label is linked (InputLabel id + Select labelId) or the select
// carries an aria-label, so this reads the sources and fails for any dropdown that has neither.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('.', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx$/.test(name) && !/\.(spec|test)\.tsx$/.test(name) ? [path] : [];
  });
}

/** The JSX opening tag that starts at `start`, found by tracking braces and strings so an arrow's `=>` does not end it. */
function openingTag(src: string, start: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === quote && src[i - 1] !== '\\') quote = null;
    } else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0 && src[i - 1] !== '=') return src.slice(start, i + 1);
  }
  return src.slice(start, start + 300);
}

const NAMED = /\blabelId=|aria-labelledby=|aria-label=|'aria-label'|"aria-label"/;

function problems(): string[] {
  const found: string[] = [];
  for (const file of sourceFiles(SRC)) {
    const src = readFileSync(file, 'utf8');
    const where = (pos: number) =>
      `${file.slice(SRC.length).replace(/\\/g, '/')}:${src.slice(0, pos).split('\n').length}`;
    for (const m of src.matchAll(/<Select(?=[\s>/])/g)) {
      const tag = openingTag(src, m.index!);
      if (!NAMED.test(tag)) {
        found.push(`${where(m.index!)} <Select> has no labelId or aria-label`);
        continue;
      }
      // A literal labelId must point at a label that exists in the same file.
      const link = /\blabelId="([^"]+)"/.exec(tag);
      if (link && !src.includes(`id="${link[1]}"`)) {
        found.push(`${where(m.index!)} labelId "${link[1]}" matches no id in the file`);
      }
    }
    for (const m of src.matchAll(/<TextField(?=[\s>/])/g)) {
      const tag = openingTag(src, m.index!);
      if (/\sselect(\s|=\{true\}|>|\/)/.test(tag) && !/\blabel=|aria-label|aria-labelledby/.test(tag)) {
        found.push(`${where(m.index!)} <TextField select> has no label or aria-label`);
      }
    }
  }
  return found;
}

describe('Dropdown accessible names', () => {
  it('TEST-WEB-A11Y-001 every dropdown has an accessible name', () => {
    expect(problems()).toEqual([]);
  });

  it('TEST-WEB-A11Y-002 the check reads the sources it should', () => {
    // Guards the guard: an empty walk, or a parser that stops finding dropdowns, would make the test above pass for nothing.
    const selects = sourceFiles(SRC).reduce(
      (n, f) => n + (readFileSync(f, 'utf8').match(/<Select(?=[\s>/])/g) ?? []).length,
      0,
    );
    expect(selects).toBeGreaterThan(100);
  });
});
