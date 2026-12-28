import type {
  AnnouncementItem,
  ChildFeeChallan,
  ClassLeaveApplication,
  IncomingTransferRequest,
  OutgoingTransferRequest,
  ParentLeaveApplication,
  StudentReportCard,
} from '../types';

/**
 * Utilities for formatting and comparing dates in a specific school's timezone.
 * Uses native Intl.DateTimeFormat to avoid external heavy dependencies.
 */

export function getTodayDateString(timezone: string = 'UTC'): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(new Date());
  } catch {
    return new Date().toISOString().split('T')[0];
  }
}

export function getCurrentSchoolTime(timezone: string = 'UTC'): { timeString: string; hours: number; minutes: number } {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(new Date());
    const hourPart = parts.find((p) => p.type === 'hour')?.value || '00';
    const minutePart = parts.find((p) => p.type === 'minute')?.value || '00';
    const hours = parseInt(hourPart, 10);
    const minutes = parseInt(minutePart, 10);
    return {
      timeString: `${hourPart.padStart(2, '0')}:${minutePart.padStart(2, '0')}`,
      hours,
      minutes,
    };
  } catch {
    const now = new Date();
    return {
      timeString: `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`,
      hours: now.getUTCHours(),
      minutes: now.getUTCMinutes(),
    };
  }
}

export function getDayOfWeekInTimezone(timezone: string = 'UTC'): number {
  try {
    // en-US gives Sunday as 1st day or weekday long
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
    });
    const dayStr = formatter.format(new Date());
    const map: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    return map[dayStr] ?? new Date().getDay();
  } catch {
    return new Date().getDay();
  }
}

export function formatFriendlyDate(dateStr: string, timezone: string = 'UTC'): string {
  try {
    const [year, month, day] = dateStr.split('-').map(Number);
    const dateObj = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(dateObj);
  } catch {
    return dateStr;
  }
}

export function formatVacationDate(dateStr: string, timezone: string = 'UTC'): string {
  try {
    const [year, month, day] = dateStr.slice(0, 10).split('-').map(Number);
    if (!year || !month || !day) return dateStr;
    const dateObj = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(dateObj);
  } catch {
    return dateStr;
  }
}

export function formatAnnouncementDate(dateInput: string, timezone?: string): string {
  const raw = String(dateInput || '').trim();
  if (!raw) return '';
  try {
    let dateObj = new Date(raw);
    if (Number.isNaN(dateObj.getTime())) {
      const match = raw.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!match) return raw;
      dateObj = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
    }
    return new Intl.DateTimeFormat('en-GB', {
      ...(timezone ? { timeZone: timezone } : {}),
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(dateObj);
  } catch {
    return raw;
  }
}

export function isAnnouncementFromToday(dateInput: string): boolean {
  const raw = String(dateInput || '').trim();
  if (!raw) return false;
  const now = new Date();
  const todayY = now.getFullYear();
  const todayM = now.getMonth();
  const todayD = now.getDate();

  const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    return (
      Number(dateOnlyMatch[1]) === todayY &&
      Number(dateOnlyMatch[2]) - 1 === todayM &&
      Number(dateOnlyMatch[3]) === todayD
    );
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return false;
  return (
    parsed.getFullYear() === todayY &&
    parsed.getMonth() === todayM &&
    parsed.getDate() === todayD
  );
}

export function formatAnnouncementDateTime(dateInput: string): string {
  const raw = String(dateInput || '').trim();
  if (!raw) return '';
  try {
    const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const dateObj = new Date(
        Number(dateOnlyMatch[1]),
        Number(dateOnlyMatch[2]) - 1,
        Number(dateOnlyMatch[3]),
        12,
        0,
        0
      );
      return new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(dateObj);
    }
    const dateObj = new Date(raw);
    if (Number.isNaN(dateObj.getTime())) return raw;
    const datePart = new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(dateObj);
    const timePart = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(dateObj);
    return `${datePart}, ${timePart}`;
  } catch {
    return raw;
  }
}

export function hasUnseenTodayAnnouncement(
  announcements: Array<{ created_at: string }>,
  lastSeenIso: string | null
): boolean {
  const lastSeenTime = lastSeenIso ? Date.parse(lastSeenIso) : NaN;
  return announcements.some((item) => {
    if (!isAnnouncementFromToday(item.created_at)) return false;
    if (Number.isNaN(lastSeenTime)) return true;
    const itemTime = Date.parse(item.created_at);
    if (Number.isNaN(itemTime)) return true;
    return itemTime > lastSeenTime;
  });
}

export function getSeenTimestampForAnnouncements(
  announcements: Array<{ created_at: string }>
): string {
  const nowMs = Date.now();
  const latestItemMs = announcements.reduce((max, item) => {
    const t = Date.parse(item.created_at);
    return !Number.isNaN(t) && t > max ? t : max;
  }, 0);
  return new Date(Math.max(nowMs, latestItemMs)).toISOString();
}

export function mergeNotificationsNewestFirst(
  ...lists: AnnouncementItem[][]
): AnnouncementItem[] {
  const seenIds = new Set<string>();
  const combined: AnnouncementItem[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (!item) continue;
      const key = String(item.id || '').trim();
      if (key && seenIds.has(key)) continue;
      if (key) seenIds.add(key);
      combined.push(item);
    }
  }
  return combined.sort((a, b) => {
    const timeA = Date.parse(a.created_at || '');
    const timeB = Date.parse(b.created_at || '');
    const safeA = Number.isNaN(timeA) ? 0 : timeA;
    const safeB = Number.isNaN(timeB) ? 0 : timeB;
    return safeB - safeA;
  });
}

function formatFeeNotificationAmount(amount: string | number | null | undefined): string {
  if (amount === null || amount === undefined || String(amount).trim() === '') return '';
  const num =
    typeof amount === 'number' ? amount : Number(String(amount).replace(/,/g, '').trim());
  if (Number.isNaN(num)) {
    return `Rs. ${String(amount).trim()}`;
  }
  return `Rs. ${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(num)}`;
}

export function buildParentFeeNotificationItems(
  challans: ChildFeeChallan[],
  fallbackStudentName?: string
): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seenIds = new Set<string>();
  const seenSlips = new Set<string>();

  for (const challan of challans) {
    if (!challan || challan.status !== 'paid') continue;

    const cleanId = String(challan.challan_id || '').trim();
    const cleanSlip = String(challan.challan_no || '').trim();
    const childName = String(challan.student_name || fallbackStudentName || 'your child').trim();
    const cleanMonth = String(challan.month || '').trim().slice(0, 7);

    if (cleanId && seenIds.has(cleanId)) continue;
    const slipKey = cleanSlip
      ? `${cleanSlip.toLowerCase()}|${childName.toLowerCase()}|${cleanMonth}`
      : '';
    if (slipKey && seenSlips.has(slipKey)) continue;

    if (cleanId) seenIds.add(cleanId);
    if (slipKey) seenSlips.add(slipKey);

    const monthFallback = /^\d{4}-\d{2}$/.test(cleanMonth) ? `${cleanMonth}-01` : '';
    const eventDate =
      (challan.paid_at && challan.paid_at.trim()) ||
      (challan.updated_at && challan.updated_at.trim()) ||
      (challan.created_at && challan.created_at.trim()) ||
      monthFallback;

    const amountLabel = formatFeeNotificationAmount(challan.amount);
    const monthLabel = cleanMonth ? formatMonthYearLabel(cleanMonth) : '';
    const slipPart = cleanSlip ? ` (slip ${cleanSlip})` : '';
    const body = amountLabel
      ? `Fee paid ${amountLabel} for ${childName}${monthLabel ? ` — ${monthLabel}` : ''}${slipPart}`
      : `Fee paid for ${childName}${monthLabel ? ` — ${monthLabel}` : ''}${slipPart}`;

    items.push({
      id: `fee-paid-${cleanId || cleanSlip || `${childName}-${cleanMonth}`}`,
      title: 'Fee paid',
      body,
      created_at: eventDate,
    });
  }

  return items;
}

/**
 * Builds in-app notification items for sent student report cards.
 * Contains percentage + remarks text ONLY (no marks, grades, or subjects).
 */
export function buildParentReportCardNotificationItems(
  reportCards: StudentReportCard[]
): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seenIds = new Set<string>();

  for (const card of reportCards) {
    if (!card || card.status !== 'sent' || !card.sent_at) continue;
    const key = String(card.id || `${card.student_id}-${card.period_key}`).trim();
    if (seenIds.has(key)) continue;
    seenIds.add(key);

    const studentLabel = String(card.student_name || 'your child').trim();
    const monthLabel = formatMonthYearLabel(card.period_key);
    const pct = Math.max(0, Math.min(100, Math.round(Number(card.performance_percent) || 0)));
    const remarksText = String(card.remarks ?? '').trim();
    const body = remarksText
      ? `${studentLabel} — ${monthLabel}: ${pct}/100\n${remarksText}`
      : `${studentLabel} — ${monthLabel}: ${pct}/100`;

    items.push({
      id: `report-card-${key}-${card.sent_at}`,
      title: 'Report Card',
      body,
      created_at: card.sent_at,
    });
  }

  return items;
}

export function buildParentLeaveNotificationItems(
  applications: ParentLeaveApplication[]
): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  for (const app of applications) {
    if (app.status !== 'approved' && app.status !== 'rejected') continue;
    const eventDate =
      (app.decided_at && app.decided_at.trim()) ||
      (app.created_at && app.created_at.trim()) ||
      '';
    const childName = app.student_name || 'your child';

    if (app.status === 'approved') {
      const fromLabel = app.from_date ? formatVacationDate(app.from_date) : '';
      const toLabel = app.to_date ? formatVacationDate(app.to_date) : '';
      items.push({
        id: `leave-parent-${app.id}`,
        title: 'Leave approved',
        body: `Leave approved for ${childName} (${fromLabel} to ${toLabel})`,
        created_at: eventDate,
      });
    } else {
      items.push({
        id: `leave-parent-${app.id}`,
        title: 'Leave not approved',
        body: `Leave not approved for ${childName}. Please contact school.`,
        created_at: eventDate,
      });
    }
  }
  return items;
}

export function buildTeacherLeaveNotificationItems(
  applications: ClassLeaveApplication[]
): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  for (const app of applications) {
    if (app.status !== 'pending') continue;
    const days = Number.isFinite(app.days) && app.days > 0 ? app.days : 1;
    const dayLabel = days === 1 ? '1 day' : `${days} days`;
    const childName = app.student_name || 'Student';
    const eventDate =
      (app.created_at && app.created_at.trim()) ||
      (app.from_date && app.from_date.trim()) ||
      '';
    items.push({
      id: `leave-teacher-${app.id}`,
      title: 'Leave application',
      body: `Leave application: ${childName}, ${dayLabel}`,
      created_at: eventDate,
    });
  }
  return items;
}

export function buildTeacherTransferNotificationItems(
  incoming: IncomingTransferRequest[],
  outgoing: OutgoingTransferRequest[]
): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];

  for (const req of incoming) {
    if (req.status !== 'pending') continue;
    const dateLabel = req.date ? formatVacationDate(req.date) : '';
    const detailParts = [
      req.subject_name,
      req.class_name,
    ].filter(Boolean).join(' · ');
    const slotParts = [
      req.period_no > 0 ? `Period ${req.period_no}` : '',
      dateLabel,
    ].filter(Boolean).join(', ');
    const eventDate =
      (req.created_at && req.created_at.trim()) ||
      (req.date && req.date.trim()) ||
      '';
    items.push({
      id: `transfer-in-${req.id}`,
      title: 'Period transfer request',
      body: `${req.from_name || 'A teacher'} wants to transfer ${detailParts || 'a period'}${slotParts ? ` (${slotParts})` : ''}.`,
      created_at: eventDate,
    });
  }

  for (const req of outgoing) {
    if (req.status !== 'accepted' && req.status !== 'declined') continue;
    const dateLabel = req.date ? formatVacationDate(req.date) : '';
    const detailParts = [
      req.subject_name,
      req.class_name,
    ].filter(Boolean).join(' · ');
    const slotParts = [
      req.period_no > 0 ? `Period ${req.period_no}` : '',
      dateLabel,
    ].filter(Boolean).join(', ');
    const eventDate =
      (req.decided_at && req.decided_at.trim()) ||
      (req.created_at && req.created_at.trim()) ||
      (req.date && req.date.trim()) ||
      '';

    if (req.status === 'accepted') {
      items.push({
        id: `transfer-out-${req.id}`,
        title: 'Transfer accepted',
        body: `${req.to_name || 'Teacher'} accepted ${detailParts || 'your period'}${slotParts ? ` (${slotParts})` : ''}.`,
        created_at: eventDate,
      });
    } else {
      items.push({
        id: `transfer-out-${req.id}`,
        title: 'Transfer declined',
        body: `${req.to_name || 'Teacher'} declined ${detailParts || 'your period'}${slotParts ? ` (${slotParts})` : ''}.`,
        created_at: eventDate,
      });
    }
  }

  return items;
}

export function formatChatTimestamp(dateInput: string): string {
  const raw = String(dateInput || '').trim();
  if (!raw) return '';
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return '';

  const now = new Date();
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();

  if (sameDay) {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(dt);
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    dt.getFullYear() === yesterday.getFullYear() &&
    dt.getMonth() === yesterday.getMonth() &&
    dt.getDate() === yesterday.getDate();

  if (isYesterday) return 'Yesterday';

  if (dt.getFullYear() === now.getFullYear()) {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
    }).format(dt);
  }

  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(dt);
}

export function getPreviousMonthStr(monthStr: string): string {
  const match = String(monthStr || '').trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return monthStr;
  let year = Number(match[1]);
  let month = Number(match[2]) - 1;
  if (month < 1) {
    month = 12;
    year -= 1;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

const MONTH_NAME_TO_NUMBER: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/**
 * Normalizes month representations ("2026-12-01", "December 2026", "Dec 2026",
 * "12/2026", "2026/12", "2026-12") into canonical "YYYY-MM".
 */
export function normalizeMonthKey(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';

  // ISO YYYY-MM or YYYY-MM-DD or timestamp
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2}|T.*)?$/);
  if (isoMatch) {
    const monthNum = Number(isoMatch[2]);
    if (monthNum >= 1 && monthNum <= 12) {
      return `${isoMatch[1]}-${String(monthNum).padStart(2, '0')}`;
    }
  }

  // MM/YYYY or MM-YYYY
  const mmYyyyMatch = s.match(/^(\d{1,2})[-/](\d{4})$/);
  if (mmYyyyMatch) {
    const monthNum = Number(mmYyyyMatch[1]);
    if (monthNum >= 1 && monthNum <= 12) {
      return `${mmYyyyMatch[2]}-${String(monthNum).padStart(2, '0')}`;
    }
  }

  // "December 2026", "Dec 2026", "Dec, 2026", "December-2026"
  const monthFirst = s.toLowerCase().match(/^([a-z]+)[\s,\-/]+(\d{4})$/);
  if (monthFirst) {
    const m = MONTH_NAME_TO_NUMBER[monthFirst[1]];
    if (m) return `${monthFirst[2]}-${m}`;
  }

  // "2026 December", "2026-Dec"
  const yearFirst = s.toLowerCase().match(/^(\d{4})[\s,\-/]+([a-z]+)$/);
  if (yearFirst) {
    const m = MONTH_NAME_TO_NUMBER[yearFirst[2]];
    if (m) return `${yearFirst[1]}-${m}`;
  }

  return '';
}

export function formatMonthYearLabel(monthStr: string): string {
  const normalized = normalizeMonthKey(monthStr) || String(monthStr || '').trim();
  const match = normalized.match(/^(\d{4})-(\d{2})$/);
  if (!match) return monthStr;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!year || month < 1 || month > 12) return monthStr;
  try {
    const dateObj = new Date(Date.UTC(year, month - 1, 1, 12, 0, 0));
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'long',
      year: 'numeric',
    }).format(dateObj);
  } catch {
    return monthStr;
  }
}

/**
 * Checks if the current time in the school's timezone has passed the cutoff time.
 * @param cutoffTime string in "HH:MM" format (e.g. "08:00")
 * @param timezone string school timezone (e.g. "Asia/Karachi", "UTC")
 */
export function isCutoffPassed(cutoffTime: string = '08:00', timezone: string = 'UTC'): {
  passed: boolean;
  minutesRemaining: number;
  cutoffFormatted: string;
  currentTimeFormatted: string;
} {
  const current = getCurrentSchoolTime(timezone);
  const [cutoffH, cutoffM] = (cutoffTime || '08:00').split(':').map((v) => parseInt(v, 10) || 0);

  const currentTotalMinutes = current.hours * 60 + current.minutes;
  const cutoffTotalMinutes = cutoffH * 60 + cutoffM;

  const passed = currentTotalMinutes >= cutoffTotalMinutes;
  const minutesRemaining = Math.max(0, cutoffTotalMinutes - currentTotalMinutes);

  return {
    passed,
    minutesRemaining,
    cutoffFormatted: `${String(cutoffH).padStart(2, '0')}:${String(cutoffM).padStart(2, '0')}`,
    currentTimeFormatted: current.timeString,
  };
}
