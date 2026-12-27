import type { FactItem, NoteItem, ReminderItem, UnknownMessageItem } from '../src/shared/types.js';
import { loadConfig } from './config.js';
import { JsonFileRepository } from './memory/jsonFileStore.js';
import { MemoryService } from './memory/memoryService.js';

const defaultRepo = new JsonFileRepository({ filePath: loadConfig().dataFile });
const defaultMemory = new MemoryService(defaultRepo);

export function saveMemory(key: string, value: string): FactItem {
  return defaultMemory.saveFact(key, value, 'fact', 'legacy');
}

export function getMemory(key: string): string | null {
  return defaultMemory.getFactValue(key);
}

export function deleteMemory(key: string): boolean {
  return defaultMemory.deleteFact(key);
}

export function listMemory(): FactItem[] {
  return defaultMemory.listFacts();
}

export function addNote(text: string): NoteItem {
  return defaultMemory.addNote(text);
}

export function listNotes(): NoteItem[] {
  return defaultMemory.listNotes();
}

export function deleteNote(id: number): boolean {
  return defaultMemory.deleteNote(id);
}

export function addReminder(text: string, whenAt: string): ReminderItem {
  return defaultMemory.addReminder(text, whenAt, false);
}

export function listReminders(): ReminderItem[] {
  return defaultMemory.listReminders();
}

export function deleteReminder(id: number): boolean {
  return defaultMemory.deleteReminder(id);
}

export function logUnknown(message: string, confidence: number): void {
  defaultMemory.logUnknown(message, confidence);
}

export function listUnknown(): UnknownMessageItem[] {
  return defaultMemory.listUnknown();
}

export function clearUnknown(): void {
  defaultMemory.clearUnknown();
}

export function clearAllServerData(): void {
  defaultMemory.clearAll();
}
