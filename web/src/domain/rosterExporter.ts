import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { LeaveRequest, Shift, SpecialDateObj, Store, User } from '../types/domain';
import {
  addDaysIso,
  daysBetweenIso,
  expandShiftsForDay,
  formatDateAU,
  getMondayOfWeek,
  getMonthDates,
  parseTimeToSeconds,
  secondsToTimeStr,
} from './rosterUtils';

interface RawSegment {
  startSec: number;
  endSec: number;
  onLeave: boolean;
}

function toTimestamp(dateIso: string, sec: number): string {
  return `${dateIso}T${secondsToTimeStr(sec)}`;
}

function normalizeLeaveIso(dt: string): string {
  const s = (dt || '').replace(' ', 'T');
  return s.length === 16 ? `${s}:00` : s.slice(0, 19);
}

/** Exact port of ExportToolController.buildShiftSegments(). */
function buildShiftSegmentsExact(
  shift: Shift,
  dayIso: string,
  allLeaves: LeaveRequest[]
): RawSegment[] {
  if (!shift.shiftStartTime || !shift.shiftEndTime) return [];
  const shiftStart = parseTimeToSeconds(shift.shiftStartTime);
  const shiftEnd = parseTimeToSeconds(shift.shiftEndTime);
  if (!(shiftStart < shiftEnd)) return [];

  const dayStartIso = toTimestamp(dayIso, shiftStart);
  const dayEndIso = toTimestamp(dayIso, shiftEnd);

  const relevant = allLeaves.filter((lr) => {
    if (lr.userID !== shift.userID) return false;
    const fromIso = normalizeLeaveIso(lr.fromDate);
    const toIso = normalizeLeaveIso(lr.toDate);
    return toIso > dayStartIso && fromIso < dayEndIso;
  });

  if (relevant.length === 0) {
    return [{ startSec: shiftStart, endSec: shiftEnd, onLeave: false }];
  }

  const boundarySet = new Set<number>([shiftStart, shiftEnd]);
  for (const lr of relevant) {
    const fromIso = normalizeLeaveIso(lr.fromDate);
    const toIso = normalizeLeaveIso(lr.toDate);
    const clampStart = fromIso < dayStartIso ? dayStartIso : fromIso;
    const clampEnd = toIso > dayEndIso ? dayEndIso : toIso;
    const leaveStart = parseTimeToSeconds(clampStart.slice(11, 19));
    const leaveEnd = parseTimeToSeconds(clampEnd.slice(11, 19));
    if (leaveStart >= shiftStart && leaveStart <= shiftEnd) boundarySet.add(leaveStart);
    if (leaveEnd >= shiftStart && leaveEnd <= shiftEnd) boundarySet.add(leaveEnd);
  }

  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);
  const out: RawSegment[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const segStart = boundaries[i];
    const segEnd = boundaries[i + 1];
    if (!(segStart < segEnd)) continue;
    const subStartIso = toTimestamp(dayIso, segStart);
    const subEndIso = toTimestamp(dayIso, segEnd);
    let onLeave = false;
    for (const lr of relevant) {
      const fromIso = normalizeLeaveIso(lr.fromDate);
      const toIso = normalizeLeaveIso(lr.toDate);
      if (!(fromIso > subStartIso) && !(toIso < subEndIso)) {
        onLeave = true;
        break;
      }
    }
    out.push({ startSec: segStart, endSec: segEnd, onLeave });
  }
  return out;
}

function findLeaveType(
  userId: number,
  dayIso: string,
  startSec: number,
  endSec: number,
  leaves: LeaveRequest[]
): string {
  const subStartIso = toTimestamp(dayIso, startSec);
  const subEndIso = toTimestamp(dayIso, endSec);
  for (const lr of leaves) {
    if (lr.userID !== userId) continue;
    const fromIso = normalizeLeaveIso(lr.fromDate);
    const toIso = normalizeLeaveIso(lr.toDate);
    if (!(fromIso > subStartIso) && !(toIso < subEndIso)) {
      return lr.leaveType || 'On Leave';
    }
  }
  return 'On Leave';
}

function calculateShiftDurationHours(startSec: number, endSec: number): string {
  let minutes: number;
  if (endSec < startSec) {
    minutes = Math.floor((86400 - startSec + endSec) / 60);
  } else {
    minutes = Math.floor((endSec - startSec) / 60);
  }
  return (minutes / 60).toFixed(2);
}

function fmtHHmm(sec: number): string {
  return secondsToTimeStr(sec).slice(0, 5);
}

/**
 * Exact 10-column Excel clipboard TSV matching controllers/ExportToolController.copyToClipboard().
 */
export function buildRosterExcelTsv(params: {
  yearMonth: string;
  users: User[];
  shifts: Shift[];
  modifications: Shift[];
  leaves: LeaveRequest[];
  specialDates?: SpecialDateObj[];
}): string {
  const { yearMonth, users, shifts, modifications, leaves, specialDates = [] } = params;
  if (shifts.length === 0) {
    throw new Error('No shifts found for the selected month.');
  }

  const userMap = new Map<number, User>();
  for (const u of users) userMap.set(u.userID, u);

  const dates = getMonthDates(yearMonth);
  let out =
    'Date\tUserID\tName\tStartTime\tFinishTime\tTotal Hours\t30min Breaks\t10min Breaks\tPublicHoliday\tLeaveType\n';
  const seenLines = new Set<string>();

  const pushRow = (
    dateIso: string,
    u: User,
    seg: RawSegment,
    thirtyMinBreaks: number,
    tenMinBreaks: number,
    isPublicHoliday: boolean,
    leaveType: string
  ) => {
    const row = `${formatDateAU(dateIso)}\t${u.userID}\t${u.first_name} ${u.last_name}\t${fmtHHmm(seg.startSec)}\t${fmtHHmm(seg.endSec)}\t${calculateShiftDurationHours(seg.startSec, seg.endSec)}\t${thirtyMinBreaks || 0}\t${tenMinBreaks || 0}\t${isPublicHoliday ? 'Yes' : 'No'}\t${leaveType}\n`;
    if (!seenLines.has(row)) {
      seenLines.add(row);
      out += row;
    }
  };

  for (const currentDate of dates) {
    const isPublicHoliday = specialDates.some(
      (sd) => sd.eventDate === currentDate && sd.storeStatus === 'Public Holiday'
    );

    const dayShifts: Shift[] = [];
    for (const s of shifts) {
      if (s.shiftStartDate === currentDate) dayShifts.push(s);
    }
    for (const s of shifts) {
      if (!s.repeating || !s.shiftStartDate || !s.daysPerRepeat || s.daysPerRepeat <= 0) continue;
      const diff = daysBetweenIso(s.shiftStartDate, currentDate);
      if (
        diff >= 0 &&
        diff % s.daysPerRepeat === 0 &&
        (!s.shiftEndDate || currentDate <= s.shiftEndDate)
      ) {
        dayShifts.push(s);
      }
    }

    for (const shift of dayShifts) {
      const mod = modifications.find(
        (m) => m.shiftID === shift.shiftID && m.originalDate === currentDate
      );

      if (mod) {
        // 1) Original shift's on-leave segments only
        const originalUser = userMap.get(shift.userID);
        if (originalUser) {
          for (const seg of buildShiftSegmentsExact(shift, currentDate, leaves)) {
            if (seg.startSec === seg.endSec || !seg.onLeave) continue;
            const leaveType = findLeaveType(shift.userID, currentDate, seg.startSec, seg.endSec, leaves);
            pushRow(
              currentDate,
              originalUser,
              seg,
              shift.thirtyMinBreaks || 0,
              shift.tenMinBreaks || 0,
              isPublicHoliday,
              leaveType
            );
          }
        }
        // 2) Covering (modified) shift if it still falls on currentDate
        if (mod.shiftStartDate === null || mod.shiftStartDate === currentDate) {
          const coveringUser = userMap.get(mod.userID);
          if (coveringUser) {
            for (const seg of buildShiftSegmentsExact(mod, currentDate, leaves)) {
              if (seg.startSec === seg.endSec || seg.onLeave) continue;
              pushRow(
                currentDate,
                coveringUser,
                seg,
                mod.thirtyMinBreaks || 0,
                mod.tenMinBreaks || 0,
                isPublicHoliday,
                ''
              );
            }
          }
        }
      } else {
        const user = userMap.get(shift.userID);
        if (!user) continue;
        for (const seg of buildShiftSegmentsExact(shift, currentDate, leaves)) {
          if (seg.startSec === seg.endSec) continue;
          const leaveType = seg.onLeave
            ? findLeaveType(shift.userID, currentDate, seg.startSec, seg.endSec, leaves)
            : '';
          pushRow(
            currentDate,
            user,
            seg,
            shift.thirtyMinBreaks || 0,
            shift.tenMinBreaks || 0,
            isPublicHoliday,
            leaveType
          );
        }
      }
    }

    // Modifications moved onto currentDate from a different originalDate
    for (const mod of modifications) {
      if (mod.shiftStartDate && mod.shiftStartDate === currentDate && mod.shiftStartDate !== mod.originalDate) {
        const user = userMap.get(mod.userID);
        if (!user) continue;
        for (const seg of buildShiftSegmentsExact(mod, currentDate, leaves)) {
          if (seg.startSec === seg.endSec) continue;
          const leaveType = seg.onLeave
            ? findLeaveType(mod.userID, currentDate, seg.startSec, seg.endSec, leaves)
            : '';
          pushRow(
            currentDate,
            user,
            seg,
            mod.thirtyMinBreaks || 0,
            mod.tenMinBreaks || 0,
            isPublicHoliday,
            leaveType
          );
        }
      }
    }
  }

  return out;
}

function fmtCompactTime(timeStr: string): string {
  const sec = parseTimeToSeconds(timeStr);
  const h24 = Math.floor(sec / 3600) % 24;
  const m = Math.floor((sec % 3600) / 60);
  const ampm = h24 >= 12 ? 'pm' : 'am';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12}${ampm}` : `${h12}:${String(m).padStart(2, '0')}${ampm}`;
}

/**
 * Generates an A4 portrait fortnight roster PDF matching ExportToolController.generatePDF()
 * (grouped by uppercase role: PHARMACIST, PHARMACY ASSISTANTS, OCCASIONAL STAFF, then alphabetical).
 */
export async function buildFortnightRosterPdf(params: {
  store: Store;
  startDateIso: string;
  shifts: Shift[];
  modifications: Shift[];
  leaves: LeaveRequest[];
  users?: User[];
  specialDates?: SpecialDateObj[];
}): Promise<Uint8Array> {
  const { store, startDateIso, shifts, modifications, leaves, users = [], specialDates = [] } = params;
  const monday = getMondayOfWeek(startDateIso);
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const pageW = 595.28; // A4 portrait matching PDRectangle.A4
  const pageH = 841.89;
  const margin = 40;
  const colNameW = 120;
  const colDateW = (pageW - 2 * margin - colNameW) / 7;
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const specialMap = new Map<string, string>();
  for (const sd of specialDates) {
    if (!specialMap.has(sd.eventDate) && sd.note) specialMap.set(sd.eventDate, sd.note);
  }

  // Group employees by uppercase role matching ExportToolController.java:601-607
  const empsByRole = new Map<string, User[]>();
  const sourceUsers =
    users.length > 0
      ? users
      : Array.from(
          new Map(
            shifts.map((s) => [
              s.userID,
              {
                userID: s.userID,
                first_name: s.first_name || 'Staff',
                last_name: s.last_name || '',
                nickname: s.nickname || '',
                role: s.role || 'STAFF',
                username: '',
                password: '',
                active: true,
                inactiveDate: null,
                textColour: '#fff',
                bgColour: '#0F60FF',
              } as User,
            ])
          ).values()
        );

  for (const u of sourceUsers) {
    if (!u.role) continue;
    const key = u.role.toUpperCase();
    const list = empsByRole.get(key) || [];
    list.push(u);
    empsByRole.set(key, list);
  }
  const fixedOrder = ['PHARMACIST', 'PHARMACY ASSISTANTS', 'OCCASIONAL STAFF'];
  const roles: string[] = [];
  for (const r of fixedOrder) if (empsByRole.has(r)) roles.push(r);
  for (const r of Array.from(empsByRole.keys()).sort()) {
    if (!fixedOrder.includes(r)) roles.push(r);
  }

  let page = pdfDoc.addPage([pageW, pageH]);
  let y = pageH - margin - 25;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin + 20) {
      page = pdfDoc.addPage([pageW, pageH]);
      y = pageH - margin - 25;
    }
  };

  for (let week = 0; week < 2; week++) {
    const wStart = addDaysIso(monday, week * 7);
    const wEnd = addDaysIso(wStart, 6);
    const dates = Array.from({ length: 7 }, (_, i) => addDaysIso(wStart, i));

    ensureSpace(80);
    const title = `ROSTER - WEEK ${week + 1} - ${formatDateAU(wStart).slice(0, 5)} to ${formatDateAU(wEnd).slice(0, 5)}`;
    const titleW = bold.widthOfTextAtSize(title, 11);
    page.drawText(title, { x: (pageW - titleW) / 2, y, size: 11, font: bold, color: rgb(0.1, 0.1, 0.15) });
    y -= 20;

    // Day headers row
    const headerH = 24;
    page.drawRectangle({
      x: margin,
      y: y - headerH,
      width: pageW - 2 * margin,
      height: headerH,
      color: rgb(0.95, 0.95, 0.97),
      borderColor: rgb(0.75, 0.75, 0.8),
      borderWidth: 0.5,
    });
    page.drawText(store.storeName.slice(0, 22), {
      x: margin + 4,
      y: y - 14,
      size: 7.5,
      font: bold,
      color: rgb(0.25, 0.25, 0.3),
    });
    for (let d = 0; d < 7; d++) {
      const dx = margin + colNameW + d * colDateW;
      const lbl = `${dayNames[d]} ${formatDateAU(dates[d]).slice(0, 5)}`;
      page.drawText(lbl, { x: dx + 4, y: y - 11, size: 7.5, font: bold, color: rgb(0.2, 0.2, 0.25) });
      const note = specialMap.get(dates[d]);
      if (note) {
        page.drawText(note.slice(0, 14), { x: dx + 4, y: y - 20, size: 6, font: italic, color: rgb(0.75, 0.2, 0.2) });
      }
    }
    y -= headerH;

    for (const role of roles) {
      const roleUsers = empsByRole.get(role) || [];
      const activeUsers = roleUsers.filter((u) =>
        dates.some((d) =>
          expandShiftsForDay(d, shifts, modifications, leaves).some((seg) => seg.shift.userID === u.userID)
        )
      );
      if (activeUsers.length === 0) continue;

      ensureSpace(16 + activeUsers.length * 22);
      // Role divider row
      const roleW = bold.widthOfTextAtSize(role, 7.5);
      page.drawRectangle({
        x: margin,
        y: y - 13,
        width: pageW - 2 * margin,
        height: 13,
        color: rgb(0.92, 0.94, 0.98),
        borderColor: rgb(0.75, 0.75, 0.8),
        borderWidth: 0.4,
      });
      page.drawText(role, { x: margin + (pageW - 2 * margin - roleW) / 2, y: y - 9.5, size: 7.5, font: bold, color: rgb(0.2, 0.25, 0.35) });
      y -= 13;

      for (const u of activeUsers) {
        const daySegs = dates.map((d) =>
          expandShiftsForDay(d, shifts, modifications, leaves).filter((seg) => seg.shift.userID === u.userID)
        );
        const maxLines = Math.max(1, ...daySegs.map((s) => s.length));
        const rowH = Math.max(20, maxLines * 10 + 8);
        ensureSpace(rowH);

        page.drawRectangle({
          x: margin,
          y: y - rowH,
          width: pageW - 2 * margin,
          height: rowH,
          borderColor: rgb(0.8, 0.8, 0.84),
          borderWidth: 0.4,
        });
        page.drawText(`${u.first_name} ${u.last_name}`.slice(0, 22), {
          x: margin + 4,
          y: y - 13,
          size: 8.5,
          font,
          color: rgb(0.15, 0.15, 0.2),
        });
        for (let d = 0; d < 7; d++) {
          const dx = margin + colNameW + d * colDateW;
          page.drawLine({
            start: { x: dx, y },
            end: { x: dx, y: y - rowH },
            thickness: 0.3,
            color: rgb(0.82, 0.82, 0.86),
          });
          let ly = y - 11;
          for (const seg of daySegs[d]) {
            const text = `${fmtCompactTime(seg.startTime)}-${fmtCompactTime(seg.endTime)}`;
            page.drawText(seg.onLeave ? `Leave ${text}` : text, {
              x: dx + 3,
              y: ly,
              size: seg.onLeave ? 6.2 : 7.2,
              font: seg.onLeave ? italic : font,
              color: seg.onLeave ? rgb(0.78, 0.35, 0.12) : rgb(0.18, 0.18, 0.22),
            });
            ly -= 9.5;
          }
        }
        y -= rowH;
      }
    }

    y -= 26;
  }

  return pdfDoc.save();
}
