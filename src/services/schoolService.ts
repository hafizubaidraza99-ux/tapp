import { gatewayGetSchoolSettings, gatewayRpc } from '../lib/supabase';
import { fetchDeduped, invalidateCachePrefix } from '../lib/requestCache';
import {
  DEFAULT_SCHOOL_FUNCTIONS,
  School,
  SchoolFunctions,
  SchoolSettings,
} from '../types';

const SCHOOL_FUNCTIONS_CACHE_PREFIX = 'amelina_school_functions_';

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

  const defaultSchool: School = {
    id: schoolId,
    name: 'School',
    timezone: 'UTC',
    created_at: new Date().toISOString(),
  };

  if (!schoolId) {
    return {
      school: defaultSchool,
      settings: defaultSettings,
    };
  }

  return fetchDeduped(
    `school:details:${schoolId}`,
    async () => {
      try {
        const settingsRes = await gatewayGetSchoolSettings(schoolId);

        let settings = defaultSettings;
        if (settingsRes.data) {
          const raw = settingsRes.data as Partial<SchoolSettings>;
          const rawMessage = (raw as any).vacation_message;
          const vacationMessage =
            typeof rawMessage === 'string' && rawMessage.trim().length > 0
              ? rawMessage.trim()
              : null;
          const vacationAttendanceRequired =
            (raw as any).vacation_attendance_required === true;
          const rawKeepNoReply =
            typeof (raw as any).keep_no_reply === 'boolean'
              ? (raw as any).keep_no_reply
              : typeof (raw as any).no_reply_stays_no_reply === 'boolean'
                ? (raw as any).no_reply_stays_no_reply
                : true;

          settings = {
            ...defaultSettings,
            ...raw,
            vacation_start: raw.vacation_start ? String(raw.vacation_start) : null,
            vacation_end: raw.vacation_end ? String(raw.vacation_end) : null,
            vacation_message: vacationMessage,
            vacation_attendance_required: vacationAttendanceRequired,
            no_reply_stays_no_reply: rawKeepNoReply,
          };
        }

        return {
          school: {
            id: schoolId,
            name: (settingsRes.data as any)?.school_name || 'School',
            timezone: (settingsRes.data as any)?.timezone || 'UTC',
            created_at: new Date().toISOString(),
          },
          settings,
        };
      } catch (err) {
        console.warn('Error fetching school details:', err);
        return {
          school: defaultSchool,
          settings: defaultSettings,
        };
      }
    },
    { ttlMs: 60_000, force: options?.force }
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
