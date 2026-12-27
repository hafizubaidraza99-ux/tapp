import { gatewayGetSchoolSettings, gatewayRpc } from '../lib/supabase';
import { fetchDeduped, invalidateCachePrefix } from '../lib/requestCache';
import {
  DEFAULT_SCHOOL_FUNCTIONS,
  School,
  SchoolFunctions,
  SchoolSettings,
} from '../types';

const SCHOOL_FUNCTIONS_CACHE_PREFIX = 'amelina_school_functions_';
const SCHOOL_TIMEZONE_CACHE_PREFIX = 'amelina_school_timezone_';
const SCHOOL_NAME_CACHE_PREFIX = 'amelina_school_name_';

export function isValidIanaTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string') return false;
  const trimmed = tz.trim();
  if (!trimmed) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function saveSchoolTimezone(schoolId: string, timezone: string): void {
  if (!schoolId || !isValidIanaTimezone(timezone)) return;
  try {
    localStorage.setItem(`${SCHOOL_TIMEZONE_CACHE_PREFIX}${schoolId}`, timezone.trim());
  } catch {
    // Ignore storage quota errors
  }
}

export function getSavedSchoolTimezone(schoolId: string): string | null {
  if (!schoolId) return null;
  try {
    const val = localStorage.getItem(`${SCHOOL_TIMEZONE_CACHE_PREFIX}${schoolId}`);
    return isValidIanaTimezone(val) ? val.trim() : null;
  } catch {
    return null;
  }
}

export function isGenericSchoolName(name?: string | null): boolean {
  const clean = String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');
  return (
    !clean ||
    clean === 'school' ||
    clean === 'my school' ||
    clean === 'school name' ||
    clean === 'your school' ||
    clean === 'unknown' ||
    clean === 'unknown school' ||
    clean === 'none' ||
    clean === 'null' ||
    clean === 'undefined'
  );
}

export function saveSchoolName(schoolId: string, name: string): void {
  if (!schoolId || isGenericSchoolName(name)) return;
  try {
    localStorage.setItem(`${SCHOOL_NAME_CACHE_PREFIX}${schoolId}`, name.trim());
  } catch {
    // Ignore storage quota errors
  }
}

export function getSavedSchoolName(schoolId: string): string | null {
  if (!schoolId) return null;
  try {
    const val = localStorage.getItem(`${SCHOOL_NAME_CACHE_PREFIX}${schoolId}`);
    return val && !isGenericSchoolName(val) ? val.trim() : null;
  } catch {
    return null;
  }
}

function normalizeTimeHHMM(raw: unknown, fallback: string): string {
  const s = String(raw ?? '').trim();
  const match = s.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return fallback;
  const h = String(Math.min(23, Math.max(0, Number(match[1])))).padStart(2, '0');
  const m = String(Math.min(59, Math.max(0, Number(match[2])))).padStart(2, '0');
  return `${h}:${m}`;
}

export function invalidateSchoolCache(schoolId: string): void {
  if (!schoolId) return;
  invalidateCachePrefix(`school:details:${schoolId}`);
  invalidateCachePrefix(`school:functions:${schoolId}`);
}

export async function getSchoolDetails(
  schoolId: string,
  options?: { force?: boolean }
): Promise<{
  school: School | null;
  settings: SchoolSettings;
  loadedFromServer?: boolean;
  timezoneFromServer?: boolean;
}> {
  const defaultSettings: SchoolSettings = {
    school_id: schoolId,
    send_time: '07:00',
    reminder_minutes: 30,
    cutoff_time: '08:00',
    vacation_start: null,
    vacation_end: null,
    vacation_message: null,
    vacation_attendance_required: false,
  };

  const fallbackTz = getSavedSchoolTimezone(schoolId) || 'UTC';
  const savedName = getSavedSchoolName(schoolId);
  const defaultSchool: School = {
    id: schoolId,
    name: savedName || 'School',
    timezone: fallbackTz,
    created_at: new Date().toISOString(),
  };

  if (!schoolId) {
    return {
      school: defaultSchool,
      settings: defaultSettings,
      loadedFromServer: false,
      timezoneFromServer: false,
    };
  }

  const cacheKey = `school:details:${schoolId}`;
  if (options?.force) {
    invalidateCachePrefix(cacheKey);
  }

  return fetchDeduped(
    cacheKey,
    async () => {
      try {
        const settingsRes = await gatewayGetSchoolSettings(schoolId);
        if (settingsRes.error || !settingsRes.data) {
          return {
            school: defaultSchool,
            settings: defaultSettings,
            loadedFromServer: false,
            timezoneFromServer: false,
          };
        }

        const root = Array.isArray(settingsRes.data) ? settingsRes.data[0] : settingsRes.data;
        const rawRoot = root && typeof root === 'object' ? (root as Record<string, any>) : null;
        if (!rawRoot) {
          return {
            school: defaultSchool,
            settings: defaultSettings,
            loadedFromServer: false,
            timezoneFromServer: false,
          };
        }

        const nestedSchool = rawRoot.school && typeof rawRoot.school === 'object' ? rawRoot.school : null;
        const nestedSettings =
          rawRoot.settings && typeof rawRoot.settings === 'object'
            ? (rawRoot.settings as Record<string, any>)
            : null;
        const nestedSettingsSchool =
          nestedSettings?.school && typeof nestedSettings.school === 'object'
            ? nestedSettings.school
            : null;
        const nestedRow = rawRoot.row && typeof rawRoot.row === 'object' ? rawRoot.row : null;
        const nestedRowSchool =
          nestedRow?.school && typeof nestedRow.school === 'object' ? nestedRow.school : null;
        const raw: Record<string, any> = nestedSettings
          ? { ...rawRoot, ...nestedSettings }
          : nestedRow
            ? { ...rawRoot, ...nestedRow }
            : rawRoot;

        const rawMessage = raw.vacation_message;
        const vacationMessage =
          typeof rawMessage === 'string' && rawMessage.trim().length > 0
            ? rawMessage.trim()
            : null;
        const vacationAttendanceRequired = raw.vacation_attendance_required === true;
        const rawKeepNoReply =
          typeof raw.keep_no_reply === 'boolean'
            ? raw.keep_no_reply
            : typeof raw.no_reply_stays_no_reply === 'boolean'
              ? raw.no_reply_stays_no_reply
              : true;

        const reminderVal = Number(raw.reminder_after_minutes ?? raw.reminder_minutes);
        const settings: SchoolSettings = {
          ...defaultSettings,
          ...(raw as Partial<SchoolSettings>),
          school_id: schoolId,
          send_time: normalizeTimeHHMM(raw.send_time, defaultSettings.send_time),
          cutoff_time: normalizeTimeHHMM(raw.cutoff_time, defaultSettings.cutoff_time),
          reminder_minutes: Number.isFinite(reminderVal)
            ? Math.max(0, Math.round(reminderVal))
            : defaultSettings.reminder_minutes,
          vacation_start: raw.vacation_start ? String(raw.vacation_start).slice(0, 10) : null,
          vacation_end: raw.vacation_end ? String(raw.vacation_end).slice(0, 10) : null,
          vacation_message: vacationMessage,
          vacation_attendance_required: vacationAttendanceRequired,
          no_reply_stays_no_reply: rawKeepNoReply,
        };

        const rawNameCandidates = [
          raw.school_name,
          rawRoot.school_name,
          nestedSchool?.name,
          nestedSchool?.school_name,
          nestedSettings?.school_name,
          nestedSettingsSchool?.name,
          nestedSettingsSchool?.school_name,
          nestedRow?.school_name,
          nestedRowSchool?.name,
          nestedRowSchool?.school_name,
          raw.name,
        ];
        let resolvedName = savedName || 'School';
        for (const cand of rawNameCandidates) {
          if (typeof cand === 'string' && !isGenericSchoolName(cand)) {
            resolvedName = cand.trim();
            saveSchoolName(schoolId, resolvedName);
            break;
          }
        }

        const tzCandidates = [
          raw.timezone,
          raw.school_timezone,
          rawRoot.timezone,
          rawRoot.school_timezone,
          nestedSchool?.timezone,
          nestedSchool?.school_timezone,
          nestedSettings?.timezone,
          nestedSettings?.school_timezone,
          nestedSettingsSchool?.timezone,
          nestedSettingsSchool?.school_timezone,
          nestedRow?.timezone,
          nestedRow?.school_timezone,
          nestedRowSchool?.timezone,
          nestedRowSchool?.school_timezone,
        ];
        let serverTimezone: string | null = null;
        for (const cand of tzCandidates) {
          if (isValidIanaTimezone(cand)) {
            serverTimezone = cand.trim();
            break;
          }
        }

        if (serverTimezone) {
          saveSchoolTimezone(schoolId, serverTimezone);
        }

        const resolvedTimezone = serverTimezone || getSavedSchoolTimezone(schoolId) || 'UTC';

        return {
          school: {
            id: schoolId,
            name: resolvedName,
            timezone: resolvedTimezone,
            created_at: new Date().toISOString(),
          },
          settings,
          loadedFromServer: true,
          timezoneFromServer: Boolean(serverTimezone),
        };
      } catch (err) {
        console.warn('Error fetching school details:', err);
        return {
          school: defaultSchool,
          settings: defaultSettings,
          loadedFromServer: false,
          timezoneFromServer: false,
        };
      }
    },
    {
      ttlMs: 30_000,
      force: options?.force,
      shouldCache: (res) => res.loadedFromServer === true,
    }
  );
}

function normalizeSchoolFunctionsRow(raw: unknown): SchoolFunctions | null {
  const row = Array.isArray(raw) ? raw[0] : raw;
  if (!row || typeof row !== 'object') return null;
  const obj = row as Record<string, unknown>;
  if ('ok' in obj && obj.ok !== true) return null;

  return {
    teacher_attendance: obj.teacher_attendance !== false,
    student_attendance: obj.student_attendance !== false,
    fees: obj.fees !== false,
    announcements: obj.announcements !== false,
    absent_alert: obj.absent_alert !== false,
    monthly_report: obj.monthly_report !== false,
  };
}

export function getCachedSchoolFunctions(schoolId: string): SchoolFunctions {
  if (!schoolId) return { ...DEFAULT_SCHOOL_FUNCTIONS };
  try {
    const raw = localStorage.getItem(`${SCHOOL_FUNCTIONS_CACHE_PREFIX}${schoolId}`);
    if (!raw) return { ...DEFAULT_SCHOOL_FUNCTIONS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SCHOOL_FUNCTIONS };
    const obj = parsed as Record<string, unknown>;
    return {
      teacher_attendance: obj.teacher_attendance !== false,
      student_attendance: obj.student_attendance !== false,
      fees: obj.fees !== false,
      announcements: obj.announcements !== false,
      absent_alert: obj.absent_alert !== false,
      monthly_report: obj.monthly_report !== false,
    };
  } catch {
    return { ...DEFAULT_SCHOOL_FUNCTIONS };
  }
}

export async function getSchoolFunctions(
  schoolId: string,
  options?: { force?: boolean }
): Promise<SchoolFunctions> {
  if (!schoolId) return { ...DEFAULT_SCHOOL_FUNCTIONS };

  return fetchDeduped(
    `school:functions:${schoolId}`,
    async () => {
      try {
        const { data, error } = await gatewayRpc('get_school_functions', {
          p_school_id: schoolId,
        });

        if (error || !data) {
          return { ...DEFAULT_SCHOOL_FUNCTIONS };
        }

        const normalized = normalizeSchoolFunctionsRow(data);
        if (!normalized) {
          return { ...DEFAULT_SCHOOL_FUNCTIONS };
        }

        try {
          localStorage.setItem(
            `${SCHOOL_FUNCTIONS_CACHE_PREFIX}${schoolId}`,
            JSON.stringify(normalized)
          );
        } catch {
          // Ignore storage quota errors
        }

        return normalized;
      } catch {
        // Never hide features on fetch failure
        return { ...DEFAULT_SCHOOL_FUNCTIONS };
      }
    },
    { ttlMs: 60_000, force: options?.force }
  );
}
