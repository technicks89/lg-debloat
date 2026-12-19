import { isTV, rootShell } from './bridge';
import { parsePreferences } from './storage';
import type { Preferences } from './types';

// Home's settings live in its web storage, which webOS deletes with the app, so a
// restore and reinstall would start from defaults. A root-only copy outside the app
// survives that; Home reads it back only when its own storage is empty.
export const BACKUP_FILE = '/var/lib/lg-debloat-home-preferences.json';
const MAX_BYTES = 512 * 1024;

export function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// The payload is base64 (A-Z a-z 0-9 + / =), so it is safe inside single quotes.
export function backupCommand(value: Preferences): string {
  const payload = encodeBase64(JSON.stringify(value));
  return `printf '%s' '${payload}' | base64 -d > ${BACKUP_FILE}.tmp && chmod 600 ${BACKUP_FILE}.tmp && mv ${BACKUP_FILE}.tmp ${BACKUP_FILE}`;
}

// null: no usable backup (missing, unreadable, or another format).
export function parseBackup(output: string): Preferences | null {
  try {
    const value = JSON.parse(output);
    if (!value || typeof value !== 'object' || value.version !== 1) return null;
  } catch {
    return null;
  }
  return parsePreferences(output);
}

export async function readBackup(): Promise<Preferences | null> {
  if (!isTV()) return null;
  const output = await rootShell(
    `if [ -f ${BACKUP_FILE} ]; then head -c ${MAX_BYTES} ${BACKUP_FILE}; fi`,
    MAX_BYTES,
  );
  return output.trim() ? parseBackup(output) : null;
}

export async function writeBackup(value: Preferences): Promise<void> {
  if (!isTV()) return;
  const command = backupCommand(value);
  if (command.length > MAX_BYTES) throw new Error('Settings are too large to back up.');
  await rootShell(command);
}
