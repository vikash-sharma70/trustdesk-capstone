import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSeedPack, PackValidationError } from '../../src/seed/packLoader.js';

const DATA_DIR = path.resolve('../data');
const tempDirs: string[] = [];

function copyPack(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'trustdesk-pack-'));
  cpSync(DATA_DIR, dir, { recursive: true });
  tempDirs.push(dir);
  return dir;
}

function mutateJson(dir: string, file: string, mutate: (data: unknown[]) => void): void {
  const target = path.join(dir, file);
  const data = JSON.parse(readFileSync(target, 'utf8')) as unknown[];
  mutate(data);
  writeFileSync(target, JSON.stringify(data));
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('loadSeedPack', () => {
  it('loads the complete capstone pack', async () => {
    const pack = await loadSeedPack(DATA_DIR);
    expect(pack.customers).toHaveLength(6);
    expect(pack.orders).toHaveLength(6);
    expect(pack.tickets).toHaveLength(8);
    expect(pack.tools).toHaveLength(6);
    expect(pack.evalCases).toHaveLength(8);
    expect(pack.knowledgeFiles).toHaveLength(8);
    expect(pack.knowledgeFiles[0]?.sourcePath).toMatch(/^data\/knowledge_base\/.+\.md$/);
  });

  it('rejects a ticket that references an order of another customer', async () => {
    const dir = copyPack();
    mutateJson(dir, 'tickets.json', (tickets) => {
      (tickets[0] as { order_id: string }).order_id = 'ord_5002';
    });
    await expect(loadSeedPack(dir)).rejects.toThrow(/does not belong/);
  });

  it('rejects malformed records with the offending path', async () => {
    const dir = copyPack();
    mutateJson(dir, 'orders.json', (orders) => {
      (orders[0] as { placed_at: string }).placed_at = '20-06-2026';
    });
    await expect(loadSeedPack(dir)).rejects.toThrow(PackValidationError);
    await expect(loadSeedPack(dir)).rejects.toThrow(/orders\.json: 0\.placed_at/);
  });

  it('rejects duplicate identifiers', async () => {
    const dir = copyPack();
    mutateJson(dir, 'customers.json', (customers) => customers.push(customers[0]));
    await expect(loadSeedPack(dir)).rejects.toThrow(/duplicate id 'cus_1001'/);
  });

  it('rejects eval cases pointing to unknown tickets', async () => {
    const dir = copyPack();
    const file = path.join(dir, 'eval_cases.jsonl');
    writeFileSync(
      file,
      `${readFileSync(file, 'utf8')}\n{"case_id":"eval_x","ticket_id":"tkt_missing","input":"x","expected":{}}\n`,
    );
    await expect(loadSeedPack(dir)).rejects.toThrow(/unknown ticket tkt_missing/);
  });
});
