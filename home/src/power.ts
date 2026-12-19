import { isTV, rootShell } from './bridge';

// Idle power-off watcher installed by lg-debloat --idle-off (tv/idle/idle-off.sh).
// It rereads the minutes file on every check, so a change applies within 30 s.
const SCRIPT = '/var/lib/lg-debloat-idle-off.sh';
const CONFIG = '/var/lib/lg-debloat-idle-minutes';
export const IDLE_OFF_DEFAULT = 15;
export const IDLE_OFF_CHOICES: readonly number[] = [0, 15, 30, 60, 120, 240];

// null: the watcher is not installed, so the setting is hidden.
export function parseIdleOff(output: string): number | null {
  const value = output.trim();
  if (value === 'absent') return null;
  if (!/^[0-9]{1,8}$/.test(value)) return IDLE_OFF_DEFAULT;
  return Math.min(Number(value), 1440);
}

export function validIdleOff(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440;
}

export async function readIdleOff(): Promise<number | null> {
  if (!isTV()) return null;
  return parseIdleOff(
    await rootShell(
      `if [ -f ${SCRIPT} ]; then if [ -f ${CONFIG} ]; then head -c 8 ${CONFIG}; else echo ${IDLE_OFF_DEFAULT}; fi; else echo absent; fi`,
    ),
  );
}

export async function writeIdleOff(minutes: number): Promise<void> {
  if (!validIdleOff(minutes)) throw new Error('Unsupported idle time.');
  if (!isTV()) return;
  await rootShell(
    `test -f ${SCRIPT} && printf '%s\\n' ${minutes} > ${CONFIG}.tmp && chmod 644 ${CONFIG}.tmp && mv ${CONFIG}.tmp ${CONFIG}`,
  );
}
