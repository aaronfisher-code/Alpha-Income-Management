import type { LeaveRequest, Shift, ShiftSegment, Store } from '../types/domain';

export function daysBetweenIso(startIso: string, endIso: string): number {
  const a = new Date(`${startIso}T00:00:00Z`).getTime();
  const b = new Date(`${endIso}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function getLocalTodayIso(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Past months whose end date is more than 2 days ago are finalized in MySQL cache
 * and do not need an automatic live Z WebSocket round-trip on every navigation
 * (unless the cache is empty). The current month and the 2-day grace window after
 * month-end still auto-refresh from Z in the background to capture delayed closes.
 */
export function shouldAutoSyncRangeFromZ(
  endIso: string,
  hasCachedRows: boolean,
  todayIso = getLocalTodayIso()
): boolean {
  if (!hasCachedRows) return true;
  return daysBetweenIso(endIso, todayIso) <= 2;
}

export function parseTimeToSeconds(timeStr: string): number {
  const parts = timeStr.split(':').map(Number);
  return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
}

export function secondsToTimeStr(secs: number): string {
  const clamped = Math.max(0, Math.min(86399, Math.floor(secs)));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function format12HourParts(timeStr: string): { time: string; ampm: 'AM' | 'PM' } {
  const [hRaw, mRaw] = timeStr.split(':').map(Number);
  const h = hRaw || 0;
  const m = mRaw || 0;
  const ampm: 'AM' | 'PM' = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return {
    time: `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    ampm,
  };
}

export function parse12HourToTimeStr(input: string): string | null {
  const trimmed = input.trim().toUpperCase();
  const m = trimmed.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  const suffix = m[3];
  if (minute < 0 || minute > 59) return null;
  if (suffix) {
    if (hour < 1 || hour > 12) return null;
    if (suffix === 'PM' && hour !== 12) hour += 12;
    if (suffix === 'AM' && hour === 12) hour = 0;
  } else if (hour < 0 || hour > 23) {
    return null;
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}

export function getMondayOfWeek(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  const day = d.getUTCDay(); // 0 Sun .. 6 Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

export function getMonthDates(yearMonth: string): string[] {
  const [y, m] = yearMonth.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: days }, (_, i) => `${yearMonth}-${String(i + 1).padStart(2, '0')}`);
}

export function formatDateAU(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export function parseDateAU(input: string, fallbackYear = new Date().getFullYear()): string | null {
  const trimmed = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const full = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (full) {
    const d = Number(full[1]);
    const m = Number(full[2]);
    const y = Number(full[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }
  const short = trimmed.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (short) {
    const d = Number(short[1]);
    const m = Number(short[2]);
    const dt = new Date(Date.UTC(fallbackYear, m - 1, d));
    if (dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return `${fallbackYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return null;
}

/**
 * Exact port of RosterUtils.java & RosterPageController.java shift expansion
 * + modification overrides + leave clamping/segment splitting.
 */
export function expandShiftsForDay(
  dayIso: string,
  shifts: Shift[],
  modifications: Shift[],
  leaves: LeaveRequest[]
): ShiftSegment[] {
  const effectiveShifts: Array<{ shift: Shift; isModified: boolean; modifiedFields?: ShiftSegment['modifiedFields'] }> = [];

  for (const s of shifts) {
    if (!s.shiftStartDate) continue;
    const delta = daysBetweenIso(s.shiftStartDate, dayIso);
    const active =
      s.shiftStartDate === dayIso ||
      (s.repeating && s.daysPerRepeat > 0 && delta >= 0 && delta % s.daysPerRepeat === 0);
    if (!active) continue;
    if (s.shiftEndDate && s.shiftEndDate < dayIso) continue;

    const mod = modifications.find((m) => m.shiftID === s.shiftID && m.originalDate === dayIso);
    if (mod) {
      if (mod.shiftStartDate === null) continue; // Cancelled occurrence
      if (mod.shiftStartDate === dayIso) {
        effectiveShifts.push({
          shift: { ...s, ...mod },
          isModified: true,
          modifiedFields: {
            user: mod.userID !== s.userID,
            startTime: mod.shiftStartTime !== s.shiftStartTime,
            endTime: mod.shiftEndTime !== s.shiftEndTime,
          },
        });
      }
      continue;
    }

    effectiveShifts.push({ shift: s, isModified: false });
  }

  // Modifications moved onto this day from another originalDate
  for (const mod of modifications) {
    if (mod.shiftStartDate === dayIso && mod.originalDate && mod.originalDate !== dayIso) {
      const base = shifts.find((s) => s.shiftID === mod.shiftID);
      effectiveShifts.push({
        shift: { ...(base || {}), ...mod } as Shift,
        isModified: true,
        modifiedFields: {
          user: base ? mod.userID !== base.userID : false,
          startTime: base ? mod.shiftStartTime !== base.shiftStartTime : false,
          endTime: base ? mod.shiftEndTime !== base.shiftEndTime : false,
        },
      });
    }
  }

  const segments: ShiftSegment[] = [];
  for (const entry of effectiveShifts) {
    const { shift, isModified, modifiedFields } = entry;
    const shiftStartSec = parseTimeToSeconds(shift.shiftStartTime);
    const shiftEndSec = parseTimeToSeconds(shift.shiftEndTime);
    if (shiftEndSec <= shiftStartSec) continue;

    // Find overlapping leaves for this user on dayIso
    const overlapping = leaves
      .filter((lr) => lr.userID === shift.userID)
      .map((lr) => {
        const fromDay = lr.fromDate.slice(0, 10);
        const toDay = lr.toDate.slice(0, 10);
        if (toDay < dayIso || fromDay > dayIso) return null;
        const leaveStart = fromDay < dayIso ? 0 : parseTimeToSeconds(lr.fromDate.slice(11, 19));
        const leaveEnd = toDay > dayIso ? 86399 : parseTimeToSeconds(lr.toDate.slice(11, 19));
        const clampedStart = Math.max(shiftStartSec, leaveStart);
        const clampedEnd = Math.min(shiftEndSec, leaveEnd);
        if (clampedEnd <= clampedStart) return null;
        return { start: clampedStart, end: clampedEnd, lr };
      })
      .filter((x): x is { start: number; end: number; lr: LeaveRequest } => x !== null)
      .sort((a, b) => a.start - b.start);

    if (overlapping.length === 0) {
      segments.push({
        shift,
        displayDate: dayIso,
        startTime: shift.shiftStartTime,
        endTime: shift.shiftEndTime,
        onLeave: false,
        isModified,
        modifiedFields,
      });
      continue;
    }

    let cursor = shiftStartSec;
    for (const ov of overlapping) {
      if (ov.start > cursor) {
        segments.push({
          shift,
          displayDate: dayIso,
          startTime: secondsToTimeStr(cursor),
          endTime: secondsToTimeStr(ov.start),
          onLeave: false,
          isModified,
          modifiedFields,
        });
      }
      const segStart = Math.max(cursor, ov.start);
      if (ov.end > segStart) {
        segments.push({
          shift,
          displayDate: dayIso,
          startTime: secondsToTimeStr(segStart),
          endTime: secondsToTimeStr(ov.end),
          onLeave: true,
          leaveRequest: ov.lr,
          isModified,
          modifiedFields,
        });
        cursor = ov.end;
      }
    }
    if (cursor < shiftEndSec) {
      segments.push({
        shift,
        displayDate: dayIso,
        startTime: secondsToTimeStr(cursor),
        endTime: secondsToTimeStr(shiftEndSec),
        onLeave: false,
        isModified,
        modifiedFields,
      });
    }
  }

  return segments.sort((a, b) => a.startTime.localeCompare(b.startTime));
}

export interface RosterPeriodSummary {
  dayDurations: Map<string, number>;
  openDays: number;
  openDuration: number;
  partialDays: number;
  totalDays: number;
}

export function computeRosterSummary(
  store: Store,
  dates: string[],
  shifts: Shift[],
  modifications: Shift[],
  leaves: LeaveRequest[]
): RosterPeriodSummary {
  const dayDurations = new Map<string, number>();
  let openDays = 0;
  let openDuration = 0;
  let partialDays = 0;
  const storeHours = store.storeHours > 0 ? store.storeHours : 8;

  for (const day of dates) {
    const working = expandShiftsForDay(day, shifts, modifications, leaves).filter((seg) => !seg.onLeave);
    if (working.length === 0) {
      dayDurations.set(day, 0);
      continue;
    }
    let earliest = Infinity;
    let latest = -Infinity;
    for (const seg of working) {
      earliest = Math.min(earliest, parseTimeToSeconds(seg.startTime));
      latest = Math.max(latest, parseTimeToSeconds(seg.endTime));
    }
    const hours = Math.floor((latest - earliest) / 3600);
    const duration = hours > 0 ? hours / storeHours : 0;
    dayDurations.set(day, duration);
    if (duration > 0) {
      openDays++;
      openDuration += duration;
      if (duration < 0.5) partialDays++;
    }
  }

  return {
    dayDurations,
    openDays,
    openDuration,
    partialDays,
    totalDays: dates.length,
  };
}
