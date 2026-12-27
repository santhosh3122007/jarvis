import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { JsonFileRepository } from '../server/memory/jsonFileStore.js';
import { MemoryService } from '../server/memory/memoryService.js';

const tempDirs: string[] = [];

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-mem-'));
  tempDirs.push(dir);
  return path.join(dir, 'jarvis-db.json');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Persistent Memory Repository & MemoryService', () => {
  it('persists facts, preferences, notes, reminders, and conversations across reloads', () => {
    const dbPath = makeTempDbPath();
    const repo1 = new JsonFileRepository({ filePath: dbPath });
    const mem1 = new MemoryService(repo1);

    mem1.saveFact('user_name', 'Santhosh', 'fact');
    mem1.saveFact('preferred_language', 'Tanglish', 'preference');
    mem1.addNote('Buy milk');
    mem1.addReminder('Stretch', '2026-12-31T10:00:00.000Z');
    mem1.recordTurn('conv-1', 'user', 'What is my favorite city?');
    mem1.recordTurn('conv-1', 'assistant', 'Chennai.');

    // Reload from disk in a brand new repository instance
    const repo2 = new JsonFileRepository({ filePath: dbPath });
    const mem2 = new MemoryService(repo2);

    expect(mem2.getFactValue('user_name')).toBe('Santhosh');
    expect(mem2.listPreferences()).toHaveLength(1);
    expect(mem2.listNotes()).toHaveLength(1);
    expect(mem2.listReminders()).toHaveLength(1);
    expect(mem2.searchHistory('favorite', 'conv-1')).toHaveLength(1);
  });

  it('recovers from corrupted primary file using .bak backup', () => {
    const dbPath = makeTempDbPath();
    const repo1 = new JsonFileRepository({ filePath: dbPath });
    repo1.upsertFact('user_name', 'Santhosh');
    repo1.upsertFact('city', 'Chennai'); // triggers backup copy of previous valid state

    // Corrupt primary JSON
    fs.writeFileSync(dbPath, '{broken json', 'utf-8');

    const repo2 = new JsonFileRepository({ filePath: dbPath });
    expect(repo2.getFact('user_name')?.value).toBe('Santhosh');
  });

  it('deduplicates identical notes and normalizes fact keys', () => {
    const repo = new JsonFileRepository({ filePath: null });
    const mem = new MemoryService(repo);

    const n1 = mem.addNote('Buy milk');
    const n2 = mem.addNote('  buy   milk ');
    expect(n1.id).toBe(n2.id);
    expect(mem.listNotes()).toHaveLength(1);

    mem.saveFact('Favorite Color', 'Cyan');
    mem.saveFact('favorite_color', 'Electric Blue');
    expect(mem.listFacts()).toHaveLength(1);
    expect(mem.getFactValue('favorite_color')).toBe('Electric Blue');
  });

  it('filters sensitive keys and never cuts JSON mid-object when formatting prompts', () => {
    const repo = new JsonFileRepository({ filePath: null });
    const mem = new MemoryService(repo);

    mem.saveFact('user_name', 'Santhosh');
    mem.saveFact('wifi_password', 'super-secret-value');
    mem.saveFact('api_key_note', 'do-not-leak');
    for (let i = 0; i < 30; i++) {
      mem.saveFact(`fact_${i}`, 'x'.repeat(120));
    }

    const formatted = mem.formatFactsForPrompt(mem.listFacts(), 500);
    expect(() => JSON.parse(formatted)).not.toThrow();
    expect(formatted).not.toContain('super-secret-value');
    expect(formatted).not.toContain('do-not-leak');
    expect(formatted.length).toBeLessThanOrEqual(500);
  });

  it('retrieves relevant memories matching query tokens', () => {
    const repo = new JsonFileRepository({ filePath: null });
    const mem = new MemoryService(repo);

    mem.saveFact('user_name', 'Santhosh');
    mem.saveFact('home_city', 'Chennai');
    mem.saveFact('favorite_food', 'Dosa');

    const results = mem.retrieveRelevantFacts('What is my home city?', 2);
    expect(results.some((f) => f.key === 'home_city')).toBe(true);
    expect(results.some((f) => f.key === 'user_name')).toBe(true);
  });
});
