import {
  gatewayAction,
  gatewayGetSchoolSettings,
  isConnectionError,
  CONNECTION_ERROR_MESSAGE,
} from '../lib/supabase';
import { parseWorkingDayIndexes, toIsoWorkingDays } from '../utils/workingDays';
import {
  AttendanceStatus,
  DEFAULT_SCHOOL_FUNCTIONS,
  FeeChallanExtraField,
  FeeChallanSection,
  FeePaymentMethod,
  HeadAnnouncementAudience,
  HeadAnnouncementItem,
  HeadAttendanceWeekData,
  HeadClassAttendanceSummary,
  HeadClassFeeSection,
  HeadClassItem,
  HeadCoverEntry,
  HeadDashboardStats,
  HeadFeeChallan,
  HeadFeeChallanDesign,
  HeadFeeSummary,
  HeadHalfLeaveItem,
  HeadLeaveApplication,
  HeadPaperGridCell,
  HeadPaperTimetableData,
  HeadPeriodTiming,
  HeadSchoolSettings,
  HeadSession,
  HeadStudentAttendanceRoster,
  HeadStudentAttendanceRow,
  HeadStudentItem,
  HeadSubjectItem,
  HeadTeacherAttendanceRow,
  HeadTeacherItem,
  HeadTeacherSubjectItem,
  HeadTimetableEditorSlot,
  HeadTimetableEntry,
  LeaveApplicationStatus,
  ParentFeeStatus,
  SchoolFunctions,
  SchoolSettings,
  StudentParentStatus,
  TeacherCodeStatus,
} from '../types';
import {
  getSavedSchoolName,
  getSchoolFunctions,
  invalidateSchoolCache,
  isGenericSchoolName,
  saveSchoolName,
  saveSchoolTimezone,
} from './schoolService';
import { isActiveScheduleRow, normalizeScheduleDate } from '../utils/timetableCleaner';
import { fetchDeduped, getCached, invalidateCachePrefix } from '../lib/requestCache';

export const HEAD_SESSION_STORAGE_KEY = 'head_app_session';
export const REMEMBERED_HEAD_EMAIL_KEY = 'head_app_remembered_email';

const NOT_DEPLOYED_MESSAGE =
  "This feature isn't deployed on the server yet. Please try again once the backend update is live.";

export interface HeadFailure {
  ok: false;
  error?: string;
  notDeployed?: boolean;
  unauthorized?: boolean;
  action?: string;
}

export interface HeadResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  notDeployed?: boolean;
  unauthorized?: boolean;
  action?: string;
}

// ================================
// SESSION STORAGE (NEVER PASSWORD)
// ================================

export function getStoredHeadSession(): HeadSession | null {
  try {
    const raw = localStorage.getItem(HEAD_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.headId !== 'string' ||
      !parsed.headId.trim() ||
      typeof parsed.schoolId !== 'string' ||
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken.trim()
    ) {
      return null;
    }
    const savedSchoolName = getSavedSchoolName(parsed.schoolId);
    const rawName = String(parsed.schoolName || '').trim();
    return {
      headId: parsed.headId,
      email: String(parsed.email || ''),
      name: String(parsed.name || 'Principal'),
      schoolId: parsed.schoolId,
      schoolName: (!isGenericSchoolName(rawName) ? rawName : savedSchoolName) || 'School',
      schoolTimezone: String(parsed.schoolTimezone || 'UTC'),
      accessToken: parsed.accessToken,
      ...(parsed.expiresAt ? { expiresAt: String(parsed.expiresAt) } : {}),
      loginTime: String(parsed.loginTime || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

export function saveHeadSession(session: HeadSession): void {
  try {
    const safeSession: HeadSession = {
      headId: session.headId,
      email: session.email,
      name: session.name,
      schoolId: session.schoolId,
      schoolName: session.schoolName,
      schoolTimezone: session.schoolTimezone,
      accessToken: session.accessToken,
      ...(session.expiresAt ? { expiresAt: session.expiresAt } : {}),
      loginTime: session.loginTime,
    };
    localStorage.setItem(HEAD_SESSION_STORAGE_KEY, JSON.stringify(safeSession));
  } catch (e) {
    console.warn('Could not save head session:', e);
  }
}

let cachedSupportedTimezones: Set<string> | null | undefined;

function getSupportedTimezoneSet(): Set<string> | null {
  if (cachedSupportedTimezones !== undefined) return cachedSupportedTimezones;
  try {
    const intlAny = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    if (typeof intlAny.supportedValuesOf === 'function') {
      cachedSupportedTimezones = new Set(intlAny.supportedValuesOf('timeZone'));
      return cachedSupportedTimezones;
    }
  } catch {
    // Fall back to DateTimeFormat validation
  }
  cachedSupportedTimezones = null;
  return null;
}

export function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string') return false;
  const trimmed = tz.trim();
  if (!trimmed) return false;
  const supported = getSupportedTimezoneSet();
  if (supported && supported.has(trimmed)) return true;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function getDeviceTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidTimezone(tz)) return tz.trim();
  } catch {
    // ignore
  }
  return 'UTC';
}

export function extractSchoolTimezone(data: unknown): string | undefined {
  const root = Array.isArray(data) ? data[0] : data;
  if (!root || typeof root !== 'object') return undefined;
  const r = root as Record<string, any>;
  const nestedSchool = r.school && typeof r.school === 'object' ? r.school : null;
  const nestedSettings = r.settings && typeof r.settings === 'object' ? r.settings : null;
  const nestedSettingsSchool =
    nestedSettings?.school && typeof nestedSettings.school === 'object'
      ? nestedSettings.school
      : null;
  const nestedRow = r.row && typeof r.row === 'object' ? r.row : null;
  const nestedRowSchool =
    nestedRow?.school && typeof nestedRow.school === 'object' ? nestedRow.school : null;

  const candidates: unknown[] = [
    r.timezone,
    r.school_timezone,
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

  for (const candidate of candidates) {
    if (isValidTimezone(candidate)) {
      return candidate.trim();
    }
  }
  return undefined;
}

export function resolveHeadTimezone(
  serverPayload: unknown,
  sessionTimezone?: string | null
): string {
  const serverTz = extractSchoolTimezone(serverPayload);
  if (serverTz) return serverTz;
  if (isValidTimezone(sessionTimezone)) return sessionTimezone.trim();
  return getDeviceTimezone();
}

export function updateStoredHeadTimezone(headId: string, newTimezone: string): HeadSession | null {
  if (!isValidTimezone(newTimezone)) return null;
  const trimmed = newTimezone.trim();
  const stored = getStoredHeadSession();
  if (!stored || stored.headId !== headId) return null;
  const updated: HeadSession = { ...stored, schoolTimezone: trimmed };
  saveHeadSession(updated);
  return updated;
}

export function clearHeadSession(): void {
  try {
    localStorage.removeItem(HEAD_SESSION_STORAGE_KEY);
  } catch {}
}

export function getRememberedHeadEmail(): string {
  try {
    return localStorage.getItem(REMEMBERED_HEAD_EMAIL_KEY) || '';
  } catch {
    return '';
  }
}

export function saveRememberedHeadEmail(email: string): void {
  try {
    if (email.trim()) {
      localStorage.setItem(REMEMBERED_HEAD_EMAIL_KEY, email.trim());
    }
  } catch {}
}

export function clearRememberedHeadEmail(): void {
  try {
    localStorage.removeItem(REMEMBERED_HEAD_EMAIL_KEY);
  } catch {}
}

// ================================
// HELPERS
// ================================

function extractFirstRow(data: unknown): Record<string, any> | null {
  if (Array.isArray(data)) {
    return data.length > 0 && data[0] && typeof data[0] === 'object'
      ? (data[0] as Record<string, any>)
      : null;
  }
  if (data && typeof data === 'object') {
    return data as Record<string, any>;
  }
  return null;
}

function isNotDeployedError(err: any): boolean {
  if (!err) return false;
  const status = Number(err.status || err.statusCode || 0);
  const msg = String(err.message || err.error || err.code || '').toLowerCase();
  return (
    status === 404 ||
    msg.includes('unknown_action') ||
    msg.includes('unknown action') ||
    msg.includes('rpc_not_allowed') ||
    msg.includes('not_found') ||
    msg.includes('pgrst202')
  );
}

function isUnauthorizedError(err: any): boolean {
  if (!err) return false;
  const status = Number(err.status || err.statusCode || 0);
  const msg = String(err.message || err.error || err.code || '').toLowerCase();
  return (
    status === 401 ||
    msg.includes('unauthorized') ||
    msg.includes('invalid_token') ||
    msg.includes('session_expired') ||
    msg.includes('token_expired')
  );
}

function extractErrorText(err: any): string {
  if (!err) return '';
  if (typeof err === 'string') return err.trim();
  const nested = err.error && typeof err.error === 'object' ? err.error : null;
  const candidates = [
    err.message,
    typeof err.error === 'string' ? err.error : '',
    nested?.message,
    nested?.error,
    err.details,
    err.detail,
    err.hint,
    err.reason,
    err.msg,
    err.err,
    err.error_description,
    nested?.details,
    nested?.detail,
    nested?.hint,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return '';
}

function mapGatewayFailure(action: string, error: any, fallbackMessage: string): HeadFailure {
  if (isNotDeployedError(error)) {
    return {
      ok: false,
      notDeployed: true,
      action,
      error: NOT_DEPLOYED_MESSAGE,
    };
  }
  if (isUnauthorizedError(error)) {
    return {
      ok: false,
      unauthorized: true,
      action,
      error: 'Your session expired. Please sign in again.',
    };
  }
  const serverMessage = extractErrorText(error);
  if (serverMessage && serverMessage !== CONNECTION_ERROR_MESSAGE) {
    return {
      ok: false,
      action,
      error: serverMessage,
    };
  }
  if (isConnectionError(error)) {
    return {
      ok: false,
      action,
      error: CONNECTION_ERROR_MESSAGE,
    };
  }
  return {
    ok: false,
    action,
    error: serverMessage || fallbackMessage,
  };
}

function authArgs(session: HeadSession, extra: Record<string, any> = {}): Record<string, any> {
  return {
    access_token: session.accessToken,
    head_id: session.headId,
    school_id: session.schoolId,
    ...extra,
  };
}

function headScope(session: HeadSession): string {
  return `head:${session.schoolId}:${session.headId}`;
}

export function invalidateHeadScope(session: HeadSession): void {
  invalidateCachePrefix(`${headScope(session)}:`);
}

const MUTATION_INVALIDATIONS: Record<string, string[]> = {
  head_set_teacher_attendance: ['attendance:', 'dashboard:'],
  head_upsert_teacher: ['teachers', 'dashboard:', 'attendance:', 'timetable:'],
  head_delete_teacher: ['teachers', 'dashboard:', 'attendance:', 'timetable:'],
  head_generate_teacher_code: ['teachers'],
  head_revoke_teacher_code: ['teachers'],
  head_upsert_class: ['classes', 'dashboard:', 'attendance:', 'students:', 'timetable:'],
  head_delete_class: ['classes', 'dashboard:', 'attendance:', 'students:', 'timetable:'],
  head_upsert_student: ['students:', 'classes', 'dashboard:', 'attendance:', 'fees:'],
  head_move_student: ['students:', 'classes', 'dashboard:', 'attendance:', 'fees:'],
  head_delete_student: ['students:', 'classes', 'dashboard:', 'attendance:', 'fees:'],
  head_generate_student_parent_code: ['students:'],
  head_revoke_student_parent_code: ['students:'],
  head_save_fee_sections: ['fees:'],
  head_update_challan_design: ['fees:'],
  head_generate_challans: ['fees:', 'dashboard:'],
  head_mark_fee_paid: ['fees:', 'dashboard:'],
  head_undo_fee_paid: ['fees:', 'dashboard:'],
  head_void_fee_challan: ['fees:', 'dashboard:'],
  head_create_announcement: ['announcements'],
  head_delete_announcement: ['announcements'],
  head_decide_leave: ['leave:', 'dashboard:'],
  head_upsert_subject: ['subjects', 'timetable:'],
  head_delete_subject: ['subjects', 'timetable:'],
  head_assign_teacher_subject: ['timetable:', 'teachers'],
  head_remove_teacher_subject: ['timetable:', 'teachers'],
  head_save_periods: ['periods', 'timetable:'],
  head_save_timetable_day: ['timetable:'],
  head_set_cover: ['timetable:'],
  head_save_paper_timetable: ['timetable:'],
  head_decide_half_leave: ['half_leaves', 'attendance:', 'dashboard:'],
  head_update_settings: ['settings', 'dashboard:'],
  head_update_functions: ['settings', 'dashboard:'],
};

function applyMutationInvalidations(action: string, session: HeadSession): void {
  const prefixes = MUTATION_INVALIDATIONS[action];
  if (!prefixes || prefixes.length === 0) return;
  const scope = headScope(session);
  for (const p of prefixes) {
    invalidateCachePrefix(`${scope}:${p}`);
  }
  if (action === 'head_update_settings' || action === 'head_update_functions') {
    invalidateSchoolCache(session.schoolId);
  }
}

export function peekHeadDashboardCache(
  session: HeadSession,
  date?: string
): HeadDashboardStats | null {
  const hit = getCached<HeadResult<HeadDashboardStats>>(
    `${headScope(session)}:dashboard:${date || 'today'}`
  );
  return hit && hit.value.ok && hit.value.data ? hit.value.data : null;
}

export function peekHeadAttendanceCache(
  session: HeadSession,
  date: string
): {
  date: string;
  teachers: HeadTeacherAttendanceRow[];
  classes: HeadClassAttendanceSummary[];
} | null {
  const hit = getCached<
    HeadResult<{
      date: string;
      teachers: HeadTeacherAttendanceRow[];
      classes: HeadClassAttendanceSummary[];
    }>
  >(`${headScope(session)}:attendance:${date}`);
  return hit && hit.value.ok && hit.value.data ? hit.value.data : null;
}

export function peekHeadTeachersCache(session: HeadSession): HeadTeacherItem[] | null {
  const hit = getCached<HeadResult<HeadTeacherItem[]>>(`${headScope(session)}:teachers`);
  return hit && hit.value.ok && hit.value.data ? hit.value.data : null;
}

export function peekHeadClassesCache(session: HeadSession): HeadClassItem[] | null {
  const hit = getCached<HeadResult<HeadClassItem[]>>(`${headScope(session)}:classes`);
  return hit && hit.value.ok && hit.value.data ? hit.value.data : null;
}

export function peekHeadStudentsCache(
  session: HeadSession,
  classId?: string
): HeadStudentItem[] | null {
  const hit = getCached<HeadResult<HeadStudentItem[]>>(
    `${headScope(session)}:students:${classId || 'all'}`
  );
  return hit && hit.value.ok && hit.value.data ? hit.value.data : null;
}

export function peekHeadFeesCache(
  session: HeadSession,
  filters: { month?: string; status?: string; class_id?: string } = {}
): {
  summary: HeadFeeSummary;
  challans: HeadFeeChallan[];
  fee_sections?: HeadClassFeeSection[];
  design?: HeadFeeChallanDesign;
} | null {
  const key = `${headScope(session)}:fees:${filters.month || ''}:${filters.status || ''}:${filters.class_id || ''}`;
  const hit = getCached<
    HeadResult<{
      summary: HeadFeeSummary;
      challans: HeadFeeChallan[];
      fee_sections?: HeadClassFeeSection[];
      design?: HeadFeeChallanDesign;
    }>
  >(key);
  return hit && hit.value.ok && hit.value.data ? hit.value.data : null;
}

export function peekHeadTimetableCache(
  session: HeadSession,
  mode: 'today' | 'week',
  date?: string
): { date: string; entries: HeadTimetableEntry[]; covers: HeadCoverEntry[] } | null {
  const hit = getCached<
    HeadResult<{ date: string; entries: HeadTimetableEntry[]; covers: HeadCoverEntry[] }>
  >(`${headScope(session)}:timetable:${mode}:${date || ''}`);
  return hit && hit.value.ok && hit.value.data ? hit.value.data : null;
}

export function peekHeadSubjectsCache(session: HeadSession): HeadSubjectItem[] | null {
  const hit = getCached<HeadResult<HeadSubjectItem[]>>(`${headScope(session)}:subjects`);
  return hit && hit.value.ok && hit.value.data ? hit.value.data : null;
}

export function peekHeadSettingsCache(
  session: HeadSession
): { settings: HeadSchoolSettings; loadedFromServer: boolean } | null {
  const hit = getCached<{ settings: HeadSchoolSettings; loadedFromServer: boolean }>(
    `${headScope(session)}:settings`
  );
  return hit ? hit.value : null;
}

export function peekHeadHalfLeavesCache(session: HeadSession): HeadHalfLeaveItem[] | null {
  const hit = getCached<HeadResult<HeadHalfLeaveItem[]>>(`${headScope(session)}:half_leaves`);
  return hit && hit.value.ok && hit.value.data ? hit.value.data : null;
}

async function callHeadAction<T>(
  action: string,
  session: HeadSession,
  extra: Record<string, any> = {},
  fallbackError = 'Could not complete this request. Please try again.'
): Promise<{ ok: true; row: Record<string, any> | null; raw: any } | HeadFailure> {
  try {
    const { data, error } = await gatewayAction(action, authArgs(session, extra));
    if (error) {
      return mapGatewayFailure(action, error, fallbackError);
    }
    const row = extractFirstRow(data);
    if (row && (row.ok === false || row.success === false)) {
      const errCode = String(
        row.error || row.reason || row.message || row.details || ''
      ).toLowerCase();
      if (isNotDeployedError({ message: errCode })) {
        return { ok: false, notDeployed: true, action, error: NOT_DEPLOYED_MESSAGE };
      }
      if (isUnauthorizedError({ message: errCode })) {
        return {
          ok: false,
          unauthorized: true,
          action,
          error: 'Your session expired. Please sign in again.',
        };
      }
      const readableErr = extractErrorText(row);
      return {
        ok: false,
        action,
        error: readableErr || fallbackError,
      };
    }
    applyMutationInvalidations(action, session);
    return { ok: true, row, raw: data };
  } catch (err) {
    return mapGatewayFailure(action, err, fallbackError);
  }
}

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function firstFiniteNum(...values: unknown[]): number | undefined {
  for (const v of values) {
    if (v === null || v === undefined || v === '') continue;
    if (typeof v === 'boolean') continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function extractName(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const obj = v as Record<string, any>;
    const candidate = obj.name ?? obj.full_name ?? obj.title ?? obj.label;
    if (typeof candidate === 'string') return candidate.trim();
  }
  return '';
}

function parseWeekday(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) {
    if (v === 7) return 0;
    if (v >= 0 && v <= 6) return Math.round(v);
    return undefined;
  }
  if (typeof v === 'string') {
    const trimmed = v.trim().toLowerCase();
    if (!trimmed) return undefined;
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (n === 7) return 0;
      if (n >= 0 && n <= 6) return n;
      return undefined;
    }
    const dayMap: Record<string, number> = {
      sun: 0,
      sunday: 0,
      mon: 1,
      monday: 1,
      tue: 2,
      tues: 2,
      tuesday: 2,
      wed: 3,
      weds: 3,
      wednesday: 3,
      thu: 4,
      thur: 4,
      thurs: 4,
      thursday: 4,
      fri: 5,
      friday: 5,
      sat: 6,
      saturday: 6,
    };
    return dayMap[trimmed];
  }
  return undefined;
}

function parseTimeRange(
  rawStart: unknown,
  rawEnd: unknown,
  rawTime: unknown
): { start_time?: string; end_time?: string } {
  let start = typeof rawStart === 'string' ? rawStart.trim() : '';
  let end = typeof rawEnd === 'string' ? rawEnd.trim() : '';
  if (!start && typeof rawTime === 'string' && rawTime.trim()) {
    const parts = rawTime.split(/\s*[-–—to]+\s*/i).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 1) start = parts[0];
    if (parts.length >= 2 && !end) end = parts[1];
  }
  return {
    ...(start ? { start_time: start } : {}),
    ...(end ? { end_time: end } : {}),
  };
}

function normalizeAttendanceStatus(v: unknown): AttendanceStatus {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === 'present') return 'present';
  if (s === 'absent') return 'absent';
  if (s === 'late') return 'late';
  if (s === 'no_reply' || s === 'noreply' || s === 'no reply') return 'no_reply';
  return 'pending';
}

function normalizeLeaveStatus(v: unknown): LeaveApplicationStatus {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === 'approved') return 'approved';
  if (s === 'rejected') return 'rejected';
  return 'pending';
}

function normalizeFeeStatus(v: unknown): ParentFeeStatus | 'overdue' {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === 'paid') return 'paid';
  if (s === 'parent_done') return 'parent_done';
  if (s === 'carried_forward') return 'carried_forward';
  if (s === 'overdue') return 'overdue';
  return 'pending';
}

function normalizeAudience(v: unknown): HeadAnnouncementAudience {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === 'teachers' || s === 'teacher') return 'teachers';
  if (s === 'parents' || s === 'parent') return 'parents';
  return 'all';
}

function normalizeSections(raw: unknown): FeeChallanSection[] | null {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;
  const out: FeeChallanSection[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, any>;
    const name = String(obj.name ?? '').trim();
    if (!name && (obj.amount === null || obj.amount === undefined)) continue;
    out.push({ name: name || 'Fee', amount: obj.amount ?? 0 });
  }
  return out.length > 0 ? out : null;
}

function normalizeExtraFields(raw: unknown): FeeChallanExtraField[] {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const out: FeeChallanExtraField[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, any>;
    const label = obj.label === null || obj.label === undefined ? '' : String(obj.label).trim();
    const value = obj.value === null || obj.value === undefined ? '' : String(obj.value).trim();
    if (!label || !value) continue;
    out.push({ label, value });
    if (out.length >= 10) break;
  }
  return out;
}

// ================================
// AUTH
// ================================

export async function headLogin(
  email: string,
  password: string
): Promise<HeadResult<HeadSession>> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) {
    return {
      ok: false,
      error: 'Please enter your email and password.',
    };
  }

  try {
    const { data, error } = await gatewayAction('head_login', {
      email: cleanEmail,
      password,
    });

    if (error) {
      if (isNotDeployedError(error)) {
        return {
          ok: false,
          notDeployed: true,
          action: 'head_login',
          error:
            "Principal sign-in isn't deployed on the server yet. Please try again once the backend update is live.",
        };
      }
      if (isUnauthorizedError(error)) {
        return {
          ok: false,
          action: 'head_login',
          error: 'Incorrect email or password. Please try again.',
        };
      }
      if (isConnectionError(error)) {
        return {
          ok: false,
          action: 'head_login',
          error: CONNECTION_ERROR_MESSAGE,
        };
      }
      return {
        ok: false,
        action: 'head_login',
        error: 'Could not sign in. Please check your email and password.',
      };
    }

    const row = extractFirstRow(data);
    if (!row || row.ok === false || row.success === false) {
      const reason = String(row?.error || row?.reason || '').toLowerCase();
      if (reason.includes('invalid') || reason.includes('wrong') || reason.includes('credential')) {
        return {
          ok: false,
          action: 'head_login',
          error: 'Incorrect email or password. Please try again.',
        };
      }
      return {
        ok: false,
        action: 'head_login',
        error: 'Incorrect email or password. Please try again.',
      };
    }

    const accessToken = String(
      row.access_token ?? row.token ?? row.session_token ?? row.session?.access_token ?? ''
    ).trim();
    const headId = String(
      row.head_id ?? row.user_id ?? row.id ?? row.profile?.id ?? ''
    ).trim();
    const schoolId = String(
      row.school_id ?? row.profile?.school_id ?? row.school?.id ?? ''
    ).trim();

    if (!accessToken || !headId || !schoolId) {
      return {
        ok: false,
        action: 'head_login',
        error: 'Sign-in response was incomplete. Please try again.',
      };
    }

    const rawHeadSchoolName = String(row.school_name ?? row.school?.name ?? '').trim();
    const resolvedSchoolName =
      (!isGenericSchoolName(rawHeadSchoolName) ? rawHeadSchoolName : getSavedSchoolName(schoolId)) ||
      'School';
    if (!isGenericSchoolName(resolvedSchoolName)) {
      saveSchoolName(schoolId, resolvedSchoolName);
    }

    const session: HeadSession = {
      headId,
      email: String(row.email ?? row.profile?.email ?? cleanEmail).trim(),
      name: String(row.name ?? row.full_name ?? row.profile?.name ?? 'Principal').trim() || 'Principal',
      schoolId,
      schoolName: resolvedSchoolName,
      schoolTimezone: resolveHeadTimezone(row, null),
      accessToken,
      ...(row.expires_at ? { expiresAt: String(row.expires_at) } : {}),
      loginTime: new Date().toISOString(),
    };

    saveHeadSession(session);
    saveRememberedHeadEmail(session.email);
    return { ok: true, data: session };
  } catch (err) {
    return mapGatewayFailure(
      'head_login',
      err,
      'Could not sign in right now. Please try again.'
    );
  }
}

export async function headLogout(session: HeadSession): Promise<void> {
  invalidateHeadScope(session);
  try {
    await gatewayAction('head_logout', authArgs(session));
  } catch {
    // Best-effort server logout
  }
}

// ================================
// HOME DASHBOARD
// ================================

export async function getHeadDashboard(
  session: HeadSession,
  date?: string,
  options?: { force?: boolean }
): Promise<HeadResult<HeadDashboardStats>> {
  return fetchDeduped(
    `${headScope(session)}:dashboard:${date || 'today'}`,
    async () => {
      const res = await callHeadAction<HeadDashboardStats>(
        'head_get_dashboard',
        session,
        date ? { date } : {},
        'Could not load dashboard summary.'
      );
      if (!res.ok) return res as HeadResult<HeadDashboardStats>;
      const r = res.row || {};
      const stats = r.stats && typeof r.stats === 'object' ? r.stats : r;
      return {
        ok: true,
        data: {
          date: String(stats.date ?? date ?? new Date().toISOString().slice(0, 10)),
          teachers_total: toNum(stats.teachers_total),
          teachers_present: toNum(stats.teachers_present),
          teachers_absent: toNum(stats.teachers_absent),
          teachers_late: toNum(stats.teachers_late),
          teachers_no_reply: toNum(stats.teachers_no_reply),
          teachers_pending: toNum(stats.teachers_pending),
          students_total: toNum(stats.students_total),
          students_present: toNum(stats.students_present),
          students_absent: toNum(stats.students_absent),
          students_late: toNum(stats.students_late),
          classes_total: toNum(stats.classes_total),
          fees_collected: toNum(stats.fees_collected),
          fees_pending: toNum(stats.fees_pending),
          fees_overdue: toNum(stats.fees_overdue),
          ...(firstFiniteNum(stats.fees_total_challans, stats.total_challans) !== undefined
            ? { fees_total_challans: firstFiniteNum(stats.fees_total_challans, stats.total_challans) }
            : {}),
          ...(firstFiniteNum(stats.fees_waiting_confirmation, stats.waiting_confirmation, stats.parent_done_amount) !== undefined
            ? {
                fees_waiting_confirmation: firstFiniteNum(
                  stats.fees_waiting_confirmation,
                  stats.waiting_confirmation,
                  stats.parent_done_amount
                ),
              }
            : {}),
          pending_leave_count: toNum(stats.pending_leave_count),
          unread_chats_count: toNum(stats.unread_chats_count),
        },
      };
    },
    { ttlMs: 30_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

// ================================
// ATTENDANCE
// ================================

export async function getHeadAttendance(
  session: HeadSession,
  date: string,
  options?: { force?: boolean }
): Promise<
  HeadResult<{
    date: string;
    teachers: HeadTeacherAttendanceRow[];
    classes: HeadClassAttendanceSummary[];
  }>
> {
  return fetchDeduped(
    `${headScope(session)}:attendance:${date}`,
    () => fetchHeadAttendanceInternal(session, date),
    { ttlMs: 30_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

async function fetchHeadAttendanceInternal(
  session: HeadSession,
  date: string
): Promise<
  HeadResult<{
    date: string;
    teachers: HeadTeacherAttendanceRow[];
    classes: HeadClassAttendanceSummary[];
  }>
> {
  const res = await callHeadAction<any>(
    'head_get_attendance',
    session,
    { date },
    'Could not load attendance.'
  );
  if (!res.ok) return res as HeadResult<any>;
  const r = res.row || {};
  const rawTeachers = Array.isArray(r.teachers)
    ? r.teachers
    : Array.isArray(r.teacher_attendance)
      ? r.teacher_attendance
      : [];
  const rawClasses = Array.isArray(r.classes)
    ? r.classes
    : Array.isArray(r.student_attendance)
      ? r.student_attendance
      : Array.isArray(r.class_summaries)
        ? r.class_summaries
        : Array.isArray(r.class_attendance)
          ? r.class_attendance
          : Array.isArray(r.classes_summary)
            ? r.classes_summary
            : Array.isArray(res.raw)
              ? res.raw
              : [];

  const teachers: HeadTeacherAttendanceRow[] = rawTeachers
    .filter((t: any) => t && typeof t === 'object')
    .map((t: any) => ({
      id: String(t.id ?? t.teacher_id ?? ''),
      name: String(t.name ?? t.teacher_name ?? 'Teacher'),
      phone: String(t.phone ?? t.whatsapp_number ?? ''),
      subject_name: t.subject_name ? String(t.subject_name) : undefined,
      class_name: t.class_name ? String(t.class_name) : undefined,
      status: normalizeAttendanceStatus(t.status),
      source: t.source ? String(t.source) : undefined,
      reply_at: t.reply_at ? String(t.reply_at) : null,
      note: t.note ? String(t.note) : null,
    }))
    .filter((t: HeadTeacherAttendanceRow) => Boolean(t.id));

  let classes: HeadClassAttendanceSummary[] = rawClasses
    .filter((c: any) => c && typeof c === 'object')
    .map((c: any) => {
      const nested =
        (c.stats && typeof c.stats === 'object' ? c.stats : null) ||
        (c.counts && typeof c.counts === 'object' ? c.counts : null) ||
        (c.summary && typeof c.summary === 'object' ? c.summary : null) ||
        (c.attendance && typeof c.attendance === 'object' ? c.attendance : null) ||
        null;
      const studentsArr = Array.isArray(c.students) ? c.students : null;

      let presentFromArr: number | undefined;
      let absentFromArr: number | undefined;
      let lateFromArr: number | undefined;
      if (studentsArr) {
        presentFromArr = 0;
        absentFromArr = 0;
        lateFromArr = 0;
        for (const s of studentsArr) {
          const st = String(s?.status ?? s?.attendance_status ?? '').trim().toLowerCase();
          if (st === 'present') presentFromArr += 1;
          else if (st === 'absent') absentFromArr += 1;
          else if (st === 'late') lateFromArr += 1;
        }
      }

      const present =
        firstFiniteNum(
          c.present_count,
          c.present,
          c.present_students,
          c.out_present_count,
          nested?.present_count,
          nested?.present,
          nested?.present_students,
          presentFromArr
        ) ?? 0;
      const absent =
        firstFiniteNum(
          c.absent_count,
          c.absent,
          c.absent_students,
          c.out_absent_count,
          nested?.absent_count,
          nested?.absent,
          nested?.absent_students,
          absentFromArr
        ) ?? 0;
      const late =
        firstFiniteNum(
          c.late_count,
          c.late,
          c.late_students,
          c.out_late_count,
          nested?.late_count,
          nested?.late,
          nested?.late_students,
          lateFromArr
        ) ?? 0;
      const explicitUnmarked = firstFiniteNum(
        c.unmarked_count,
        c.unmarked,
        c.not_marked,
        c.not_marked_count,
        c.pending_count,
        c.pending,
        c.left_count,
        c.left,
        c.out_unmarked_count,
        nested?.unmarked_count,
        nested?.unmarked,
        nested?.not_marked,
        nested?.not_marked_count,
        nested?.pending_count,
        nested?.left_count
      );
      const explicitTotal = firstFiniteNum(
        c.total_students,
        c.student_count,
        c.students_total,
        c.students_count,
        c.total_count,
        c.total,
        c.count,
        c.enrolled_count,
        c.out_total_students,
        nested?.total_students,
        nested?.student_count,
        nested?.students_total,
        nested?.students_count,
        nested?.total_count,
        nested?.total,
        nested?.count,
        studentsArr ? studentsArr.length : undefined
      );

      const summed = present + absent + late + (explicitUnmarked ?? 0);
      const total =
        explicitTotal !== undefined && (explicitTotal > 0 || summed === 0)
          ? Math.max(0, Math.round(explicitTotal))
          : Math.max(0, Math.round(summed));
      const unmarked =
        explicitUnmarked !== undefined && (explicitUnmarked > 0 || present + absent + late >= total)
          ? Math.max(0, Math.round(explicitUnmarked))
          : Math.max(0, total - Math.round(present) - Math.round(absent) - Math.round(late));

      return {
        class_id: String(c.class_id ?? c.id ?? ''),
        class_name: extractName(c.class_name ?? c.name ?? c.class) || 'Class',
        total_students: total,
        present_count: Math.max(0, Math.round(present)),
        absent_count: Math.max(0, Math.round(absent)),
        late_count: Math.max(0, Math.round(late)),
        unmarked_count: unmarked,
      };
    })
    .filter((c: HeadClassAttendanceSummary) => Boolean(c.class_id));

  // Fallback: if attendance returned no classes or any class reports 0 students,
  // cross-check live school class totals from head_get_classes (and head_get_students if needed)
  if (classes.length === 0 || classes.some((c) => c.total_students === 0)) {
    try {
      const classesRes = await getHeadClasses(session);
      if (classesRes.ok && classesRes.data && classesRes.data.length > 0) {
        const countById = new Map<string, number>();
        const countByName = new Map<string, number>();
        let anyPositive = false;

        for (const cls of classesRes.data) {
          const cnt = Math.max(0, Math.round(toNum(cls.student_count)));
          if (cnt > 0) anyPositive = true;
          if (cls.id) countById.set(cls.id, cnt);
          if (cls.name) countByName.set(cls.name.trim().toLowerCase(), cnt);
        }

        if (!anyPositive) {
          const studentsRes = await getHeadStudents(session);
          if (studentsRes.ok && studentsRes.data && studentsRes.data.length > 0) {
            for (const st of studentsRes.data) {
              if (st.is_active === false) continue;
              if (st.class_id) {
                countById.set(st.class_id, (countById.get(st.class_id) ?? 0) + 1);
                anyPositive = true;
              }
              if (st.class_name) {
                const key = st.class_name.trim().toLowerCase();
                countByName.set(key, (countByName.get(key) ?? 0) + 1);
                anyPositive = true;
              }
            }
          }
        }

        if (classes.length === 0) {
          classes = classesRes.data.map((cls) => {
            const total =
              countById.get(cls.id) ??
              countByName.get(cls.name.trim().toLowerCase()) ??
              0;
            return {
              class_id: cls.id,
              class_name: cls.name,
              total_students: total,
              present_count: 0,
              absent_count: 0,
              late_count: 0,
              unmarked_count: total,
            };
          });
        } else if (anyPositive) {
          const existingIds = new Set(classes.map((c) => c.class_id));
          classes = classes.map((c) => {
            if (c.total_students > 0) return c;
            const fallbackTotal =
              countById.get(c.class_id) ??
              countByName.get(c.class_name.trim().toLowerCase()) ??
              0;
            if (fallbackTotal <= 0) return c;
            return {
              ...c,
              total_students: fallbackTotal,
              unmarked_count: Math.max(
                0,
                fallbackTotal - c.present_count - c.absent_count - c.late_count
              ),
            };
          });
          for (const cls of classesRes.data) {
            if (existingIds.has(cls.id)) continue;
            const total =
              countById.get(cls.id) ??
              countByName.get(cls.name.trim().toLowerCase()) ??
              0;
            classes.push({
              class_id: cls.id,
              class_name: cls.name,
              total_students: total,
              present_count: 0,
              absent_count: 0,
              late_count: 0,
              unmarked_count: total,
            });
          }
        }
      }
    } catch {
      // Non-fatal fallback; keep parsed attendance classes
    }
  }

  return {
    ok: true,
    data: { date: String(r.date ?? date), teachers, classes },
  };
}

export async function setHeadTeacherAttendance(
  session: HeadSession,
  params: { teacher_id: string; date: string; status: AttendanceStatus; note?: string }
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_set_teacher_attendance',
    session,
    params,
    'Could not update teacher attendance.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

// ================================
// TEACHERS
// ================================

export async function getHeadTeachers(
  session: HeadSession,
  options?: { force?: boolean }
): Promise<HeadResult<HeadTeacherItem[]>> {
  return fetchDeduped(
    `${headScope(session)}:teachers`,
    () => fetchHeadTeachersInternal(session),
    { ttlMs: 60_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

async function fetchHeadTeachersInternal(
  session: HeadSession
): Promise<HeadResult<HeadTeacherItem[]>> {
  const res = await callHeadAction<HeadTeacherItem[]>(
    'head_get_teachers',
    session,
    {},
    'Could not load teachers.'
  );
  if (!res.ok) return res as HeadResult<HeadTeacherItem[]>;
  const rawList = Array.isArray(res.raw)
    ? res.raw
    : Array.isArray(res.row?.teachers)
      ? res.row.teachers
      : Array.isArray(res.row?.items)
        ? res.row.items
        : [];
  const parseWorkingDays = (raw: any): number[] | undefined => {
    const parsed = parseWorkingDayIndexes(raw);
    if (parsed && parsed.size > 0) {
      return toIsoWorkingDays(parsed);
    }
    return undefined;
  };

  const teachers: HeadTeacherItem[] = rawList
    .filter((t: any) => t && typeof t === 'object')
    .map((t: any) => {
      const nestedActivation =
        (t.activation && typeof t.activation === 'object' ? t.activation : null) ||
        (t.auth && typeof t.auth === 'object' ? t.auth : null) ||
        (t.security && typeof t.security === 'object' ? t.security : null) ||
        null;
      const hasPin =
        t.has_pin === true ||
        t.pin_set === true ||
        t.has_pin_hash === true ||
        t.pin_hash_present === true ||
        t.pin_configured === true ||
        t.is_activated === true ||
        t.activated === true ||
        Boolean(t.activated_at) ||
        Boolean(t.pin_created_at) ||
        Boolean(t.activation_code_used_at) ||
        (typeof t.pin_hash === 'string' && t.pin_hash.trim().length > 0) ||
        nestedActivation?.has_pin === true ||
        nestedActivation?.pin_set === true;
      const hasCode =
        t.has_activation_code === true ||
        t.activation_code_set === true ||
        t.has_code === true ||
        t.code_ready === true ||
        t.is_code_ready === true ||
        t.code_set === true ||
        t.code_active === true ||
        t.activation_ready === true ||
        t.code_hash_present === true ||
        t.has_code_hash === true ||
        t.activation_code_hash_present === true ||
        t.activation_code_hash_exists === true ||
        t.activation_code_hash === true ||
        (typeof t.activation_code_hash === 'string' && t.activation_code_hash.trim().length > 0) ||
        (typeof t.activation_code === 'string' && t.activation_code.trim().length > 0) ||
        Boolean(t.activation_code_created_at) ||
        Boolean(t.activation_code_generated_at) ||
        Boolean(t.activation_code_issued_at) ||
        Boolean(t.code_generated_at) ||
        Boolean(t.activation_code_expires_at) ||
        Boolean(t.code_expires_at) ||
        nestedActivation?.has_code === true ||
        nestedActivation?.code_ready === true;
      const rawCodeStatus = String(
        t.activation_code_status ??
          t.code_status ??
          t.activation_status ??
          t.auth_status ??
          nestedActivation?.status ??
          ''
      )
        .trim()
        .toLowerCase();
      let codeStatus: TeacherCodeStatus = 'no_code';
      if (rawCodeStatus === 'pin_set' || rawCodeStatus === 'active' || rawCodeStatus === 'activated') {
        codeStatus = 'pin_set';
      } else if (
        rawCodeStatus === 'code_ready' ||
        rawCodeStatus === 'ready' ||
        rawCodeStatus === 'issued' ||
        rawCodeStatus === 'pending'
      ) {
        codeStatus = 'code_ready';
      } else if (hasPin) {
        codeStatus = 'pin_set';
      } else if (hasCode) {
        codeStatus = 'code_ready';
      }

      const workingDays = parseWorkingDays(
        t.working_days ?? t.work_days ?? t.workingDays ?? t.days
      );

      const isHeadTeacher =
        t.is_head_teacher === true ||
        t.is_head_teacher === 'true' ||
        t.is_head_teacher === 1 ||
        t.head_teacher === true ||
        t.is_class_head === true ||
        String(t.role ?? '').trim().toLowerCase() === 'head_teacher';

      const statusStr = String(t.status ?? '').trim().toLowerCase();
      const teacherIsActive = !(
        t.is_active === false ||
        t.is_active === 'false' ||
        t.is_active === 0 ||
        t.active === false ||
        t.active === 'false' ||
        t.active === 0 ||
        statusStr === 'inactive' ||
        statusStr === 'deactivated' ||
        statusStr === 'archived'
      );

      return {
        id: String(t.id ?? t.teacher_id ?? ''),
        name: String(t.name ?? 'Teacher'),
        whatsapp_number: String(t.whatsapp_number ?? t.phone ?? ''),
        subject_name: t.subject_name ? String(t.subject_name) : undefined,
        class_id: t.class_id ? String(t.class_id) : null,
        class_name: t.class_name ? String(t.class_name) : undefined,
        is_head_teacher: isHeadTeacher,
        is_active: teacherIsActive,
        working_days: workingDays,
        has_pin: hasPin,
        activation_code: t.activation_code ? String(t.activation_code) : null,
        activation_code_status: codeStatus,
      };
    })
    .filter((t: HeadTeacherItem) => Boolean(t.id));
  return { ok: true, data: teachers };
}

export async function upsertHeadTeacher(
  session: HeadSession,
  payload: {
    id?: string;
    name: string;
    whatsapp_number: string;
    subject_name?: string;
    is_head_teacher?: boolean;
    class_id?: string | null;
    working_days?: number[];
    is_active?: boolean;
  }
): Promise<HeadResult<HeadTeacherItem | null>> {
  const res = await callHeadAction<HeadTeacherItem | null>(
    'head_upsert_teacher',
    session,
    payload,
    payload.id ? 'Could not update teacher.' : 'Could not add teacher.'
  );
  if (!res.ok) return res as HeadResult<HeadTeacherItem | null>;
  return { ok: true, data: (res.row?.teacher as HeadTeacherItem) ?? null };
}

export async function deleteHeadTeacher(
  session: HeadSession,
  teacherId: string,
  deactivateOnly = true
): Promise<HeadResult<Record<string, any> | null>> {
  const res = await callHeadAction<Record<string, any> | null>(
    'head_delete_teacher',
    session,
    {
      teacher_id: teacherId,
      id: teacherId,
      deactivate_only: deactivateOnly,
      ...(deactivateOnly ? { is_active: false } : {}),
    },
    deactivateOnly ? 'Could not deactivate teacher.' : 'Could not delete teacher.'
  );
  if (!res.ok) return res as HeadResult<Record<string, any> | null>;
  return { ok: true, data: res.row };
}

// ================================
// CLASSES & STUDENTS
// ================================

export async function getHeadClasses(
  session: HeadSession,
  options?: { force?: boolean }
): Promise<HeadResult<HeadClassItem[]>> {
  return fetchDeduped(
    `${headScope(session)}:classes`,
    () => fetchHeadClassesInternal(session),
    { ttlMs: 60_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

async function fetchHeadClassesInternal(
  session: HeadSession
): Promise<HeadResult<HeadClassItem[]>> {
  const res = await callHeadAction<HeadClassItem[]>(
    'head_get_classes',
    session,
    {},
    'Could not load classes.'
  );
  if (!res.ok) return res as HeadResult<HeadClassItem[]>;
  const rawList = Array.isArray(res.raw)
    ? res.raw
    : Array.isArray(res.row?.classes)
      ? res.row.classes
      : Array.isArray(res.row?.items)
        ? res.row.items
        : [];
  const classes: HeadClassItem[] = rawList
    .filter((c: any) => c && typeof c === 'object')
    .map((c: any) => {
      const nested =
        (c.stats && typeof c.stats === 'object' ? c.stats : null) ||
        (c.counts && typeof c.counts === 'object' ? c.counts : null) ||
        null;
      const count =
        firstFiniteNum(
          c.student_count,
          c.total_students,
          c.students_total,
          c.students_count,
          c.count,
          c.total,
          nested?.student_count,
          nested?.total_students,
          Array.isArray(c.students) ? c.students.length : undefined
        ) ?? 0;
      return {
        id: String(c.id ?? c.class_id ?? ''),
        name: extractName(c.name ?? c.class_name ?? c.class) || 'Class',
        head_teacher_id: c.head_teacher_id ? String(c.head_teacher_id) : null,
        head_teacher_name: c.head_teacher_name ? String(c.head_teacher_name) : undefined,
        student_count: Math.max(0, Math.round(count)),
      };
    })
    .filter((c: HeadClassItem) => Boolean(c.id));
  return { ok: true, data: classes };
}

export async function upsertHeadClass(
  session: HeadSession,
  payload: { id?: string; name: string; head_teacher_id?: string | null }
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_upsert_class',
    session,
    payload,
    payload.id ? 'Could not update class.' : 'Could not add class.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function deleteHeadClass(
  session: HeadSession,
  classId: string
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_delete_class',
    session,
    { class_id: classId },
    'Could not delete class.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function getHeadStudents(
  session: HeadSession,
  classId?: string,
  options?: { force?: boolean }
): Promise<HeadResult<HeadStudentItem[]>> {
  return fetchDeduped(
    `${headScope(session)}:students:${classId || 'all'}`,
    () => fetchHeadStudentsInternal(session, classId),
    { ttlMs: 60_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

async function fetchHeadStudentsInternal(
  session: HeadSession,
  classId?: string
): Promise<HeadResult<HeadStudentItem[]>> {
  const res = await callHeadAction<HeadStudentItem[]>(
    'head_get_students',
    session,
    classId ? { class_id: classId } : {},
    'Could not load students.'
  );
  if (!res.ok) return res as HeadResult<HeadStudentItem[]>;
  const rawList = Array.isArray(res.raw)
    ? res.raw
    : Array.isArray(res.row?.students)
      ? res.row.students
      : Array.isArray(res.row?.items)
        ? res.row.items
        : [];
  const students: HeadStudentItem[] = rawList
    .filter((s: any) => s && typeof s === 'object')
    .map((s: any) => {
      const parentJoined =
        s.parent_joined === true ||
        s.parent_pin_set === true ||
        s.parent_status === 'joined' ||
        Boolean(s.parent_id);
      const hasParentCode =
        s.has_parent_code === true ||
        s.parent_code_set === true ||
        s.parent_code_ready === true ||
        s.parent_code_hash_present === true ||
        Boolean(s.parent_code_hash) ||
        Boolean(s.parent_activation_code_hash) ||
        s.parent_status === 'code_ready';
      const rawStatus = String(s.parent_status ?? '').toLowerCase();
      let parentStatus: StudentParentStatus = 'no_code';
      if (rawStatus === 'joined' || parentJoined) parentStatus = 'joined';
      else if (rawStatus === 'code_ready' || hasParentCode) parentStatus = 'code_ready';

      const resolvedParentName = String(
        s.parent_name ??
          s.father_name ??
          s.guardian_name ??
          s.parent_full_name ??
          (s.parent && typeof s.parent === 'object' ? s.parent.name ?? s.parent.full_name : '') ??
          ''
      ).trim();

      const stStatus = String(s.status ?? '').trim().toLowerCase();
      const studentIsActive = !(
        s.is_active === false ||
        s.is_active === 'false' ||
        s.is_active === 0 ||
        s.active === false ||
        s.active === 'false' ||
        s.active === 0 ||
        stStatus === 'inactive' ||
        stStatus === 'deactivated' ||
        stStatus === 'archived'
      );

      return {
        id: String(s.id ?? s.student_id ?? ''),
        name: String(s.name ?? s.student_name ?? 'Student'),
        roll_no: s.roll_no ? String(s.roll_no) : null,
        class_id: String(s.class_id ?? classId ?? ''),
        class_name: s.class_name ? String(s.class_name) : undefined,
        parent_name: resolvedParentName || undefined,
        parent_phone: s.parent_phone ? String(s.parent_phone) : undefined,
        parent_joined: parentJoined,
        has_parent_code: hasParentCode,
        parent_status: parentStatus,
        fee_status: s.fee_status ? String(s.fee_status) : null,
        is_active: studentIsActive,
      };
    })
    .filter((s: HeadStudentItem) => Boolean(s.id));
  return { ok: true, data: students };
}

export async function upsertHeadStudent(
  session: HeadSession,
  payload: {
    id?: string;
    name: string;
    roll_no?: string | null;
    class_id: string;
    parent_name?: string;
    parent_phone?: string;
    is_active?: boolean;
  }
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_upsert_student',
    session,
    payload,
    payload.id ? 'Could not update student.' : 'Could not add student.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function moveHeadStudent(
  session: HeadSession,
  studentId: string,
  targetClassId: string
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_move_student',
    session,
    { student_id: studentId, target_class_id: targetClassId },
    'Could not move student.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function deleteHeadStudent(
  session: HeadSession,
  studentId: string,
  options: { voidUnpaidChallans?: boolean; archiveOnly?: boolean } = {}
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_delete_student',
    session,
    {
      student_id: studentId,
      id: studentId,
      ...(options.voidUnpaidChallans ? { void_unpaid_challans: true } : {}),
      ...(options.archiveOnly ? { archive_only: true, deactivate_only: true, is_active: false } : {}),
    },
    options.archiveOnly ? 'Could not archive student.' : 'Could not remove student.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

// ================================
// FEES
// ================================

export const DEFAULT_CHALLAN_DESIGN: HeadFeeChallanDesign = {
  fee_challan_title: 'Monthly Fee Challan',
  fee_due_day: 10,
  fee_payment_line: '',
  fee_challan_note: '',
  fee_challan_extra_fields: [],
  fee_auto_send_enabled: false,
  fee_auto_send_day: 1,
};

function parseChallanDesignFromRow(raw: Record<string, any> | null | undefined): HeadFeeChallanDesign {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CHALLAN_DESIGN };
  const dueDayRaw = firstFiniteNum(raw.fee_due_day, raw.due_day);
  const autoDayRaw = firstFiniteNum(raw.fee_auto_send_day, raw.auto_send_day);
  return {
    fee_challan_title:
      typeof (raw.fee_challan_title ?? raw.title) === 'string' &&
      String(raw.fee_challan_title ?? raw.title).trim()
        ? String(raw.fee_challan_title ?? raw.title).trim()
        : DEFAULT_CHALLAN_DESIGN.fee_challan_title,
    fee_due_day:
      dueDayRaw !== undefined ? Math.min(28, Math.max(1, Math.round(dueDayRaw))) : 10,
    fee_payment_line: String(raw.fee_payment_line ?? raw.payment_line ?? '').trim(),
    fee_challan_note: String(raw.fee_challan_note ?? raw.note ?? '').trim(),
    fee_challan_extra_fields: normalizeExtraFields(
      raw.fee_challan_extra_fields ?? raw.extra_fields
    ),
    fee_auto_send_enabled:
      raw.fee_auto_send_enabled === true || raw.auto_send_enabled === true,
    fee_auto_send_day:
      autoDayRaw !== undefined ? Math.min(28, Math.max(1, Math.round(autoDayRaw))) : 1,
  };
}

export async function getHeadFees(
  session: HeadSession,
  filters: { month?: string; status?: string; class_id?: string } = {},
  options?: { force?: boolean }
): Promise<
  HeadResult<{
    summary: HeadFeeSummary;
    challans: HeadFeeChallan[];
    fee_sections?: HeadClassFeeSection[];
    design?: HeadFeeChallanDesign;
  }>
> {
  const key = `${headScope(session)}:fees:${filters.month || ''}:${filters.status || ''}:${filters.class_id || ''}`;
  return fetchDeduped(
    key,
    () => fetchHeadFeesInternal(session, filters),
    { ttlMs: 30_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

async function fetchHeadFeesInternal(
  session: HeadSession,
  filters: { month?: string; status?: string; class_id?: string } = {}
): Promise<
  HeadResult<{
    summary: HeadFeeSummary;
    challans: HeadFeeChallan[];
    fee_sections?: HeadClassFeeSection[];
    design?: HeadFeeChallanDesign;
  }>
> {
  const res = await callHeadAction<any>(
    'head_get_fees',
    session,
    filters,
    'Could not load fee records.'
  );
  if (!res.ok) return res as HeadResult<any>;
  const r = res.row || {};
  const s = r.summary && typeof r.summary === 'object' ? r.summary : r;
  const rawChallans = Array.isArray(r.challans) ? r.challans : [];
  const challans: HeadFeeChallan[] = rawChallans
    .filter((c: any) => c && typeof c === 'object')
    .map((c: any) => {
      const amount = toNum(c.amount);
      const previousDues = toNum(c.previous_dues);
      const totalRaw = firstFiniteNum(c.total, c.total_amount, c.grand_total);
      const paidAmountRaw = firstFiniteNum(c.paid_amount, c.received_amount);
      return {
        id: String(c.id ?? c.challan_id ?? ''),
        challan_no: String(c.challan_no ?? ''),
        student_id: String(c.student_id ?? ''),
        student_name: String(c.student_name ?? 'Student'),
        class_id: c.class_id ? String(c.class_id) : undefined,
        class_name: String(c.class_name ?? ''),
        month: String(c.month ?? '').slice(0, 7),
        amount,
        previous_dues: previousDues,
        ...(totalRaw !== undefined ? { total: totalRaw } : {}),
        status: normalizeFeeStatus(c.status),
        due_day: c.due_day ?? null,
        title: String(c.title ?? 'Fee Challan'),
        note: String(c.note ?? ''),
        payment_line: String(c.payment_line ?? ''),
        ...(c.school_name ? { school_name: String(c.school_name) } : {}),
        paid_at: c.paid_at ? String(c.paid_at) : null,
        paid_amount: paidAmountRaw !== undefined ? paidAmountRaw : null,
        paid_method: c.paid_method ? String(c.paid_method) : null,
        sections: normalizeSections(c.sections),
        extra_fields: normalizeExtraFields(c.extra_fields ?? c.fee_challan_extra_fields),
      };
    })
    .filter((c: HeadFeeChallan) => Boolean(c.id));

  const waitingFromChallans = challans
    .filter((c) => c.status === 'parent_done')
    .reduce((sum, c) => sum + (c.total ?? c.amount), 0);
  const totalFromChallans = challans.reduce((sum, c) => sum + (c.total ?? c.amount), 0);
  const collected = toNum(s.collected);
  const pending = toNum(s.pending);
  const overdue = toNum(s.overdue);
  const waitingVal = firstFiniteNum(s.waiting_confirmation, s.parent_done_amount, s.parent_done);
  const totalVal = firstFiniteNum(s.total_amount, s.total);

  const feeSections = Array.isArray(r.fee_sections)
    ? r.fee_sections
        .filter((sec: any) => sec && typeof sec === 'object')
        .map((sec: any, idx: number) => ({
          ...(sec.id ? { id: String(sec.id) } : {}),
          class_id: String(sec.class_id ?? ''),
          name: String(sec.name ?? '').trim(),
          amount: Math.max(0, toNum(sec.amount)),
          sort_order: toNum(sec.sort_order, idx),
        }))
        .filter((sec: HeadClassFeeSection) => Boolean(sec.class_id) && Boolean(sec.name))
    : undefined;

  const design =
    r.design && typeof r.design === 'object'
      ? parseChallanDesignFromRow(r.design as Record<string, any>)
      : undefined;

  return {
    ok: true,
    data: {
      summary: {
        collected,
        pending,
        overdue,
        total_amount: totalVal !== undefined ? totalVal : totalFromChallans,
        waiting_confirmation: waitingVal !== undefined ? waitingVal : waitingFromChallans,
        total_challans: toNum(s.total_challans, challans.length),
        paid_count: toNum(s.paid_count),
        pending_count: toNum(s.pending_count),
        parent_done_count: toNum(s.parent_done_count),
        overdue_count: toNum(s.overdue_count),
      },
      challans,
      ...(feeSections ? { fee_sections: feeSections } : {}),
      ...(design ? { design } : {}),
    },
  };
}

export async function getHeadFeeSections(
  session: HeadSession,
  classId?: string
): Promise<HeadResult<HeadClassFeeSection[]>> {
  const res = await callHeadAction<HeadClassFeeSection[]>(
    'head_get_fee_sections',
    session,
    classId ? { class_id: classId } : {},
    'Could not load fee sections.'
  );
  if (!res.ok) return res as HeadResult<HeadClassFeeSection[]>;
  const rawList = Array.isArray(res.raw)
    ? res.raw
    : Array.isArray(res.row?.sections)
      ? res.row.sections
      : Array.isArray(res.row?.fee_sections)
        ? res.row.fee_sections
        : Array.isArray(res.row?.items)
          ? res.row.items
          : [];
  const sections: HeadClassFeeSection[] = rawList
    .filter((s: any) => s && typeof s === 'object')
    .map((s: any, idx: number) => ({
      ...(s.id ? { id: String(s.id) } : {}),
      class_id: String(s.class_id ?? classId ?? ''),
      name: String(s.name ?? '').trim(),
      amount: Math.max(0, toNum(s.amount)),
      sort_order: toNum(s.sort_order, idx),
    }))
    .filter((s: HeadClassFeeSection) => Boolean(s.name))
    .sort((a: HeadClassFeeSection, b: HeadClassFeeSection) => a.sort_order - b.sort_order);
  return { ok: true, data: sections };
}

export async function saveHeadFeeSections(
  session: HeadSession,
  classId: string,
  sections: { name: string; amount: number; sort_order: number }[]
): Promise<HeadResult<null>> {
  const cleanSections = sections
    .map((s, idx) => ({
      name: s.name.trim(),
      amount: Math.max(0, toNum(s.amount)),
      sort_order: idx,
    }))
    .filter((s) => Boolean(s.name));
  const res = await callHeadAction<null>(
    'head_save_fee_sections',
    session,
    { class_id: classId, sections: cleanSections },
    'Could not save fee sections.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function getHeadChallanDesign(
  session: HeadSession
): Promise<HeadResult<HeadFeeChallanDesign>> {
  try {
    const res = await gatewayGetSchoolSettings(session.schoolId);
    if (res.error) {
      return mapGatewayFailure('get_school_settings', res.error, 'Could not load challan design.');
    }
    const raw =
      res.data && typeof res.data === 'object' ? (res.data as Record<string, any>) : {};
    return { ok: true, data: parseChallanDesignFromRow(raw) };
  } catch (err) {
    return mapGatewayFailure('get_school_settings', err, 'Could not load challan design.');
  }
}

export async function updateHeadChallanDesign(
  session: HeadSession,
  design: HeadFeeChallanDesign
): Promise<HeadResult<null>> {
  const sanitizedExtra = design.fee_challan_extra_fields
    .map((f) => ({ label: f.label.trim(), value: f.value.trim() }))
    .filter((f) => f.label && f.value)
    .slice(0, 10);
  const res = await callHeadAction<null>(
    'head_update_challan_design',
    session,
    {
      fee_challan_title: design.fee_challan_title.trim(),
      fee_due_day: Math.min(28, Math.max(1, Math.round(design.fee_due_day))),
      fee_payment_line: design.fee_payment_line.trim(),
      fee_challan_note: design.fee_challan_note.trim(),
      fee_challan_extra_fields: sanitizedExtra,
      fee_auto_send_enabled: Boolean(design.fee_auto_send_enabled),
      fee_auto_send_day: Math.min(28, Math.max(1, Math.round(design.fee_auto_send_day))),
    },
    'Could not save challan design.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function generateHeadChallans(
  session: HeadSession,
  month: string
): Promise<HeadResult<{ created_count: number; skipped_count?: number }>> {
  const res = await callHeadAction<any>(
    'head_generate_challans',
    session,
    { month },
    'Could not generate challans.'
  );
  if (!res.ok) return res as HeadResult<any>;
  const r = res.row || {};
  const created = firstFiniteNum(r.created_count, r.created, r.count, r.generated_count) ?? 0;
  const skipped = firstFiniteNum(r.skipped_count, r.skipped, r.existing_count);
  return {
    ok: true,
    data: {
      created_count: Math.max(0, Math.round(created)),
      ...(skipped !== undefined ? { skipped_count: Math.max(0, Math.round(skipped)) } : {}),
    },
  };
}

export async function markHeadFeePaid(
  session: HeadSession,
  payload: {
    challan_id: string;
    paid_amount?: number;
    paid_at?: string;
    paid_method?: FeePaymentMethod;
    note?: string;
  }
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_mark_fee_paid',
    session,
    payload,
    'Could not mark fee as paid.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function undoHeadFeePaid(
  session: HeadSession,
  challanId: string
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_undo_fee_paid',
    session,
    { challan_id: challanId },
    'Could not undo payment.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function voidHeadFeeChallan(
  session: HeadSession,
  challanId: string,
  reason?: string
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_void_fee_challan',
    session,
    {
      challan_id: challanId,
      id: challanId,
      status: 'void',
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
    },
    'Could not void fee challan.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

// ================================
// ANNOUNCEMENTS
// ================================

export async function getHeadAnnouncements(
  session: HeadSession,
  options?: { force?: boolean }
): Promise<HeadResult<HeadAnnouncementItem[]>> {
  return fetchDeduped(
    `${headScope(session)}:announcements`,
    () => fetchHeadAnnouncementsInternal(session),
    { ttlMs: 30_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

async function fetchHeadAnnouncementsInternal(
  session: HeadSession
): Promise<HeadResult<HeadAnnouncementItem[]>> {
  const res = await callHeadAction<HeadAnnouncementItem[]>(
    'head_get_announcements',
    session,
    {},
    'Could not load announcements.'
  );
  if (!res.ok) return res as HeadResult<HeadAnnouncementItem[]>;
  const rawList = Array.isArray(res.raw)
    ? res.raw
    : Array.isArray(res.row?.announcements)
      ? res.row.announcements
      : Array.isArray(res.row?.items)
        ? res.row.items
        : [];
  const items: HeadAnnouncementItem[] = rawList
    .filter((a: any) => a && typeof a === 'object')
    .map((a: any) => {
      const toTeachers =
        typeof a.to_teachers === 'boolean' ? a.to_teachers : undefined;
      const toParents =
        typeof a.to_parents === 'boolean' ? a.to_parents : undefined;
      let audience = normalizeAudience(a.audience);
      if (toTeachers !== undefined || toParents !== undefined) {
        if (toTeachers && toParents) audience = 'all';
        else if (toTeachers) audience = 'teachers';
        else if (toParents) audience = 'parents';
      }
      return {
        id: String(a.id ?? ''),
        title: String(a.title ?? 'Announcement'),
        body: String(a.body ?? ''),
        audience,
        ...(toTeachers !== undefined ? { to_teachers: toTeachers } : {}),
        ...(toParents !== undefined ? { to_parents: toParents } : {}),
        created_at: String(a.created_at ?? ''),
      };
    })
    .filter((a: HeadAnnouncementItem) => Boolean(a.id));
  return { ok: true, data: items };
}

export async function createHeadAnnouncement(
  session: HeadSession,
  payload: {
    title: string;
    body: string;
    audience: HeadAnnouncementAudience;
    to_teachers?: boolean;
    to_parents?: boolean;
  }
): Promise<HeadResult<null>> {
  const to_teachers =
    payload.to_teachers !== undefined
      ? payload.to_teachers
      : payload.audience === 'all' || payload.audience === 'teachers';
  const to_parents =
    payload.to_parents !== undefined
      ? payload.to_parents
      : payload.audience === 'all' || payload.audience === 'parents';
  const res = await callHeadAction<null>(
    'head_create_announcement',
    session,
    {
      title: payload.title,
      body: payload.body,
      audience: payload.audience,
      to_teachers,
      to_parents,
    },
    'Could not send announcement.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function deleteHeadAnnouncement(
  session: HeadSession,
  announcementId: string
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_delete_announcement',
    session,
    { announcement_id: announcementId },
    'Could not delete announcement.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

// ================================
// LEAVE APPLICATIONS
// ================================

export async function getHeadLeaveApplications(
  session: HeadSession,
  status?: string,
  options?: { force?: boolean }
): Promise<HeadResult<HeadLeaveApplication[]>> {
  return fetchDeduped(
    `${headScope(session)}:leave:${status || 'all'}`,
    () => fetchHeadLeaveApplicationsInternal(session, status),
    { ttlMs: 30_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

async function fetchHeadLeaveApplicationsInternal(
  session: HeadSession,
  status?: string
): Promise<HeadResult<HeadLeaveApplication[]>> {
  const res = await callHeadAction<HeadLeaveApplication[]>(
    'head_get_leave_applications',
    session,
    status ? { status } : {},
    'Could not load leave applications.'
  );
  if (!res.ok) return res as HeadResult<HeadLeaveApplication[]>;
  const rawList = Array.isArray(res.raw)
    ? res.raw
    : Array.isArray(res.row?.applications)
      ? res.row.applications
      : Array.isArray(res.row?.items)
        ? res.row.items
        : [];
  const apps: HeadLeaveApplication[] = rawList
    .filter((a: any) => a && typeof a === 'object')
    .map((a: any) => ({
      id: String(a.id ?? ''),
      student_id: a.student_id ? String(a.student_id) : undefined,
      student_name: String(a.student_name ?? 'Student'),
      class_name: String(a.class_name ?? ''),
      parent_phone: a.parent_phone ? String(a.parent_phone) : undefined,
      from_date: String(a.from_date ?? ''),
      to_date: String(a.to_date ?? ''),
      days: toNum(a.days, 1),
      reason: String(a.reason ?? ''),
      status: normalizeLeaveStatus(a.status),
      created_at: String(a.created_at ?? ''),
      decided_at: a.decided_at ? String(a.decided_at) : null,
    }))
    .filter((a: HeadLeaveApplication) => Boolean(a.id));
  return { ok: true, data: apps };
}

export async function decideHeadLeave(
  session: HeadSession,
  payload: { application_id: string; decision: 'approved' | 'rejected'; note?: string }
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_decide_leave',
    session,
    payload,
    'Could not update leave application.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

// ================================
// TIMETABLE
// ================================

export async function getHeadTimetable(
  session: HeadSession,
  mode: 'today' | 'week',
  date?: string,
  options?: { force?: boolean }
): Promise<HeadResult<{ date: string; entries: HeadTimetableEntry[]; covers: HeadCoverEntry[] }>> {
  return fetchDeduped(
    `${headScope(session)}:timetable:${mode}:${date || ''}`,
    () => fetchHeadTimetableInternal(session, mode, date),
    { ttlMs: 30_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

async function fetchHeadTimetableInternal(
  session: HeadSession,
  mode: 'today' | 'week',
  date?: string
): Promise<HeadResult<{ date: string; entries: HeadTimetableEntry[]; covers: HeadCoverEntry[] }>> {
  const res = await callHeadAction<any>(
    'head_get_timetable',
    session,
    { mode, ...(date ? { date } : {}) },
    'Could not load timetable.'
  );
  if (!res.ok) return res as HeadResult<any>;
  const r = res.row || {};
  const rawEntries = Array.isArray(r.entries)
    ? r.entries
    : Array.isArray(r.timetable)
      ? r.timetable
      : Array.isArray(r.periods)
        ? r.periods
        : Array.isArray(r.schedule)
          ? r.schedule
          : Array.isArray(r.lessons)
            ? r.lessons
            : Array.isArray(r.rows)
              ? r.rows
              : Array.isArray(r.items)
                ? r.items
                : Array.isArray(res.raw)
                  ? res.raw
                  : [];
  const rawCovers = Array.isArray(r.covers)
    ? r.covers
    : Array.isArray(r.cover_entries)
      ? r.cover_entries
      : Array.isArray(r.cover_lessons)
        ? r.cover_lessons
        : Array.isArray(r.substitutions)
          ? r.substitutions
          : [];

  const targetDateForCleaner =
    mode === 'today' ? normalizeScheduleDate(r.date ?? date) || undefined : undefined;

  const seenEntryIds = new Set<string>();
  const seenEntryKeys = new Set<string>();
  const entries: HeadTimetableEntry[] = [];

  rawEntries.forEach((e: any, idx: number) => {
    if (!isActiveScheduleRow(e, targetDateForCleaner)) return;
    const rawId = e.id ?? e.timetable_id ?? e.daily_timetable_id ?? e.out_id;
    const hasRealId = rawId !== null && rawId !== undefined && String(rawId).trim().length > 0;
    const id = hasRealId ? String(rawId).trim() : `entry-${idx}`;

    const weekday = parseWeekday(e.weekday ?? e.day_of_week ?? e.day ?? e.out_weekday);
    const dateVal = e.date ?? e.out_date;
    const entryDate = dateVal ? String(dateVal).trim() : undefined;

    const rawPeriod = firstFiniteNum(
      e.period_no,
      e.period_number,
      e.period,
      e.out_period_number,
      e.out_period_no,
      e.slot
    );
    const periodNo = rawPeriod !== undefined && rawPeriod > 0 ? Math.round(rawPeriod) : 0;

    const { start_time, end_time } = parseTimeRange(
      e.start_time ?? e.start ?? e.out_start_time,
      e.end_time ?? e.end ?? e.out_end_time,
      e.time ?? e.time_slot
    );

    const rawClassId =
      e.class_id ??
      e.out_class_id ??
      (e.class && typeof e.class === 'object' ? e.class.id : undefined);
    const classId =
      rawClassId !== null && rawClassId !== undefined && String(rawClassId).trim().length > 0
        ? String(rawClassId).trim()
        : undefined;
    const rawTeacherId =
      e.teacher_id ??
      e.out_teacher_id ??
      (e.teacher && typeof e.teacher === 'object' ? e.teacher.id : undefined);
    const teacherId =
      rawTeacherId !== null && rawTeacherId !== undefined && String(rawTeacherId).trim().length > 0
        ? String(rawTeacherId).trim()
        : undefined;

    const className = extractName(e.class_name ?? e.class ?? e.out_class_name);
    const subjectName = extractName(e.subject_name ?? e.subject ?? e.out_subject_name);
    const teacherName = extractName(
      e.teacher_name ?? e.teacher ?? e.head_teacher_name ?? e.out_teacher_name
    );
    const coveringTeacherName =
      extractName(
        e.covering_teacher_name ??
          e.covering_teacher ??
          e.cover_teacher_name ??
          e.substitute_teacher_name
      ) || null;

    if (
      !subjectName &&
      !teacherName &&
      !className &&
      !start_time &&
      !end_time &&
      !coveringTeacherName
    ) {
      return;
    }

    if (hasRealId && seenEntryIds.has(id)) return;
    const compositeKey = [
      entryDate || (weekday !== undefined ? `w${weekday}` : ''),
      periodNo,
      className.toLowerCase(),
      subjectName.toLowerCase(),
      teacherName.toLowerCase(),
      start_time || '',
    ].join('|');
    if (seenEntryKeys.has(compositeKey)) return;

    if (hasRealId) seenEntryIds.add(id);
    seenEntryKeys.add(compositeKey);

    entries.push({
      id,
      ...(classId ? { class_id: classId } : {}),
      ...(teacherId ? { teacher_id: teacherId } : {}),
      ...(weekday !== undefined ? { weekday } : {}),
      ...(entryDate ? { date: entryDate } : {}),
      period_no: periodNo,
      ...(start_time ? { start_time } : {}),
      ...(end_time ? { end_time } : {}),
      class_name: className,
      subject_name: subjectName,
      teacher_name: teacherName,
      covering_teacher_name: coveringTeacherName,
      is_cover: e.is_cover === true || Boolean(coveringTeacherName),
    });
  });

  // Drop orphaned entries belonging to deleted classes or deactivated teachers, and enrich missing labels.
  let cleanedEntries = entries;
  try {
    const [classesRes, teachersRes] = await Promise.all([
      getHeadClasses(session),
      getHeadTeachers(session),
    ]);
    const classesList = classesRes.ok && classesRes.data ? classesRes.data : [];
    const teachersList = teachersRes.ok && teachersRes.data ? teachersRes.data : [];

    const classById = new Map<string, HeadClassItem>();
    const classByName = new Map<string, HeadClassItem>();
    for (const cls of classesList) {
      if (cls.id) classById.set(cls.id, cls);
      if (cls.name) classByName.set(cls.name.trim().toLowerCase(), cls);
    }

    const activeTeacherById = new Map<string, HeadTeacherItem>();
    const inactiveTeacherIds = new Set<string>();
    const inactiveTeacherNames = new Set<string>();
    const teacherByName = new Map<string, HeadTeacherItem>();
    const headTeacherByClassId = new Map<string, HeadTeacherItem>();
    for (const t of teachersList) {
      if (t.is_active === false) {
        if (t.id) inactiveTeacherIds.add(t.id);
        if (t.name) inactiveTeacherNames.add(t.name.trim().toLowerCase());
        continue;
      }
      if (t.id) activeTeacherById.set(t.id, t);
      if (t.name) teacherByName.set(t.name.trim().toLowerCase(), t);
      if (t.is_head_teacher && t.class_id && !headTeacherByClassId.has(t.class_id)) {
        headTeacherByClassId.set(t.class_id, t);
      }
    }

    cleanedEntries = entries.filter((entry) => {
      if (classesList.length > 0 && entry.class_id && !classById.has(entry.class_id)) {
        return false;
      }
      if (entry.teacher_id && inactiveTeacherIds.has(entry.teacher_id)) {
        return false;
      }
      if (
        !entry.teacher_id &&
        entry.teacher_name &&
        inactiveTeacherNames.has(entry.teacher_name.trim().toLowerCase()) &&
        !teacherByName.has(entry.teacher_name.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });

    for (const entry of cleanedEntries) {
      const matchedClass =
        (entry.class_id ? classById.get(entry.class_id) : undefined) ??
        (entry.class_name ? classByName.get(entry.class_name.trim().toLowerCase()) : undefined);

      if (!entry.class_name && matchedClass?.name) {
        entry.class_name = matchedClass.name;
      }

      let matchedTeacher: HeadTeacherItem | undefined;
      if (entry.teacher_id) {
        matchedTeacher = activeTeacherById.get(entry.teacher_id);
      }
      if (!matchedTeacher && entry.teacher_name) {
        matchedTeacher = teacherByName.get(entry.teacher_name.trim().toLowerCase());
      }
      if (!matchedTeacher && matchedClass?.head_teacher_id) {
        matchedTeacher = activeTeacherById.get(matchedClass.head_teacher_id);
      }
      if (!matchedTeacher && matchedClass?.id) {
        matchedTeacher = headTeacherByClassId.get(matchedClass.id);
      }
      if (!matchedTeacher && matchedClass?.head_teacher_name) {
        matchedTeacher = teacherByName.get(matchedClass.head_teacher_name.trim().toLowerCase());
      }

      if (!entry.teacher_name) {
        if (matchedTeacher?.name) {
          entry.teacher_name = matchedTeacher.name;
        } else if (matchedClass?.head_teacher_name) {
          entry.teacher_name = matchedClass.head_teacher_name;
        }
      }
      if (!entry.subject_name && matchedTeacher?.subject_name) {
        entry.subject_name = matchedTeacher.subject_name.trim();
      }
    }
  } catch {
    // Non-fatal enrichment/orphan fallback
  }

  const seenCoverIds = new Set<string>();
  const seenCoverKeys = new Set<string>();
  const covers: HeadCoverEntry[] = [];

  rawCovers.forEach((c: any, idx: number) => {
    if (!isActiveScheduleRow(c, targetDateForCleaner)) return;
    const rawId = c.id ?? c.cover_id;
    const hasRealId = rawId !== null && rawId !== undefined && String(rawId).trim().length > 0;
    const id = hasRealId ? String(rawId).trim() : `cover-${idx}`;
    if (hasRealId && seenCoverIds.has(id)) return;

    const className = extractName(c.class_name ?? c.class);
    const subjectName = extractName(c.subject_name ?? c.subject);
    const origTeacher = extractName(c.original_teacher_name ?? c.original_teacher ?? c.from_teacher_name);
    const coverTeacher = extractName(c.covering_teacher_name ?? c.covering_teacher ?? c.to_teacher_name);
    if (!className && !subjectName && !origTeacher && !coverTeacher) return;

    const rawPeriod = firstFiniteNum(c.period_no, c.period_number, c.period);
    const periodNo = rawPeriod !== undefined && rawPeriod > 0 ? Math.round(rawPeriod) : 0;
    const coverDate = String(c.date ?? '').trim();
    const coverComposite = [
      coverDate,
      periodNo,
      className.toLowerCase(),
      subjectName.toLowerCase(),
      origTeacher.toLowerCase(),
      coverTeacher.toLowerCase(),
    ].join('|');
    if (seenCoverKeys.has(coverComposite)) return;

    if (hasRealId) seenCoverIds.add(id);
    seenCoverKeys.add(coverComposite);
    covers.push({
      id,
      date: coverDate,
      period_no: periodNo,
      class_name: className,
      subject_name: subjectName,
      original_teacher_name: origTeacher,
      covering_teacher_name: coverTeacher,
      status: String(c.status ?? 'covered'),
    });
  });

  return {
    ok: true,
    data: {
      date: String(r.date ?? date ?? new Date().toISOString().slice(0, 10)),
      entries: cleanedEntries,
      covers,
    },
  };
}

// ================================
// SETTINGS & FUNCTIONS
// (Reuses existing live read endpoints!)
// ================================

export function buildDefaultHeadSettings(
  session: HeadSession,
  options?: { useFactoryTimezone?: boolean }
): HeadSchoolSettings {
  return {
    school_id: session.schoolId,
    school_name: session.schoolName || '',
    timezone: options?.useFactoryTimezone
      ? 'UTC'
      : resolveHeadTimezone(null, session.schoolTimezone),
    send_time: '07:00',
    reminder_after_minutes: 30,
    cutoff_time: '08:00',
    keep_no_reply: true,
    student_marking_start: null,
    student_marking_end: null,
    cover_mode: 'subject',
    cover_fallback: true,
    half_leave_requires_approval: true,
    vacation_start: null,
    vacation_end: null,
    vacation_message: null,
    vacation_attendance_required: false,
    paper_start: null,
    paper_end: null,
    paper_periods: 2,
    paper_system_generated: false,
    leave_receiver: 'principal',
    leave_max_days: 3,
    leave_approval_required: true,
    absent_alert_enabled: true,
    monthly_report_enabled: true,
    fee_reminder_enabled: true,
    fn_teacher_attendance: true,
    fn_student_attendance: true,
    fn_fees: true,
    fn_announcements: true,
  };
}

export async function getHeadFullSettings(
  session: HeadSession,
  options?: { force?: boolean }
): Promise<{
  settings: HeadSchoolSettings;
  loadedFromServer: boolean;
}> {
  return fetchDeduped(
    `${headScope(session)}:settings`,
    () => fetchHeadFullSettingsInternal(session, options?.force),
    { ttlMs: 60_000, force: options?.force, shouldCache: (r) => r.loadedFromServer }
  );
}

async function fetchHeadFullSettingsInternal(
  session: HeadSession,
  force?: boolean
): Promise<{
  settings: HeadSchoolSettings;
  loadedFromServer: boolean;
}> {
  const defaults = buildDefaultHeadSettings(session);
  try {
    const [settingsRes, fns] = await Promise.all([
      gatewayGetSchoolSettings(session.schoolId),
      getSchoolFunctions(session.schoolId, { force }),
    ]);

    const root = Array.isArray(settingsRes.data) ? settingsRes.data[0] : settingsRes.data;
    const rawRoot = root && typeof root === 'object' ? (root as Record<string, any>) : {};
    const nestedSettings =
      rawRoot.settings && typeof rawRoot.settings === 'object'
        ? (rawRoot.settings as Record<string, any>)
        : null;
    const nestedFunctions =
      (rawRoot.functions && typeof rawRoot.functions === 'object'
        ? (rawRoot.functions as Record<string, any>)
        : null) ||
      (rawRoot.school_functions && typeof rawRoot.school_functions === 'object'
        ? (rawRoot.school_functions as Record<string, any>)
        : null) ||
      (nestedSettings?.functions && typeof nestedSettings.functions === 'object'
        ? (nestedSettings.functions as Record<string, any>)
        : null) ||
      null;
    const raw: Record<string, any> = nestedSettings ? { ...rawRoot, ...nestedSettings } : rawRoot;
    const loaded = root !== null && typeof root === 'object';
    const effectiveFns = fns || { ...DEFAULT_SCHOOL_FUNCTIONS };

    const reminderVal = firstFiniteNum(raw.reminder_after_minutes, raw.reminder_minutes);
    const leaveMaxVal = firstFiniteNum(raw.leave_max_days);
    const paperPeriodsVal = firstFiniteNum(raw.paper_periods);
    const rawKeepNoReply =
      typeof raw.keep_no_reply === 'boolean'
        ? raw.keep_no_reply
        : typeof raw.no_reply_stays_no_reply === 'boolean'
          ? raw.no_reply_stays_no_reply
          : true;
    const rawCoverMode = String(raw.cover_mode ?? 'subject').trim().toLowerCase();
    const rawLeaveReceiver = String(raw.leave_receiver ?? 'principal').trim().toLowerCase();
    const rawResolvedSchoolName =
      typeof (raw.school_name ?? rawRoot.school_name ?? rawRoot.school?.name ?? raw.name) ===
        'string' &&
      !isGenericSchoolName(raw.school_name ?? rawRoot.school_name ?? rawRoot.school?.name ?? raw.name)
        ? String(raw.school_name ?? rawRoot.school_name ?? rawRoot.school?.name ?? raw.name).trim()
        : '';
    if (rawResolvedSchoolName) {
      saveSchoolName(session.schoolId, rawResolvedSchoolName);
    }
    const resolvedSchoolName =
      rawResolvedSchoolName ||
      (!isGenericSchoolName(defaults.school_name) ? defaults.school_name : '') ||
      getSavedSchoolName(session.schoolId) ||
      defaults.school_name;

    const settings: HeadSchoolSettings = {
      school_id: session.schoolId,
      school_name: resolvedSchoolName,
      timezone: resolveHeadTimezone(settingsRes.data, session.schoolTimezone),
      send_time: raw.send_time ? String(raw.send_time).slice(0, 5) : defaults.send_time,
      reminder_after_minutes: reminderVal !== undefined ? Math.max(0, Math.round(reminderVal)) : 30,
      cutoff_time: raw.cutoff_time ? String(raw.cutoff_time).slice(0, 5) : defaults.cutoff_time,
      keep_no_reply: rawKeepNoReply,
      student_marking_start: raw.student_marking_start
        ? String(raw.student_marking_start).slice(0, 5)
        : null,
      student_marking_end: raw.student_marking_end
        ? String(raw.student_marking_end).slice(0, 5)
        : null,
      cover_mode: rawCoverMode === 'class' ? 'class' : 'subject',
      cover_fallback:
        typeof raw.cover_fallback === 'boolean' ? raw.cover_fallback : defaults.cover_fallback,
      half_leave_requires_approval:
        typeof raw.half_leave_requires_approval === 'boolean'
          ? raw.half_leave_requires_approval
          : defaults.half_leave_requires_approval,
      vacation_start: raw.vacation_start ? String(raw.vacation_start).slice(0, 10) : null,
      vacation_end: raw.vacation_end ? String(raw.vacation_end).slice(0, 10) : null,
      vacation_message:
        typeof raw.vacation_message === 'string' && raw.vacation_message.trim()
          ? raw.vacation_message.trim()
          : null,
      vacation_attendance_required: raw.vacation_attendance_required === true,
      paper_start: raw.paper_start ? String(raw.paper_start).slice(0, 10) : null,
      paper_end: raw.paper_end ? String(raw.paper_end).slice(0, 10) : null,
      paper_periods:
        paperPeriodsVal !== undefined
          ? Math.min(4, Math.max(1, Math.round(paperPeriodsVal)))
          : defaults.paper_periods,
      paper_system_generated: raw.paper_system_generated === true,
      leave_receiver: rawLeaveReceiver === 'head_teacher' ? 'head_teacher' : 'principal',
      leave_max_days:
        leaveMaxVal !== undefined ? Math.max(1, Math.round(leaveMaxVal)) : defaults.leave_max_days,
      leave_approval_required:
        typeof raw.leave_approval_required === 'boolean'
          ? raw.leave_approval_required
          : defaults.leave_approval_required,
      absent_alert_enabled:
        typeof raw.absent_alert_enabled === 'boolean'
          ? raw.absent_alert_enabled
          : typeof raw.absent_alert === 'boolean'
            ? raw.absent_alert
            : typeof nestedFunctions?.absent_alert === 'boolean'
              ? nestedFunctions.absent_alert
              : effectiveFns.absent_alert,
      monthly_report_enabled:
        typeof raw.monthly_report_enabled === 'boolean'
          ? raw.monthly_report_enabled
          : typeof raw.monthly_report === 'boolean'
            ? raw.monthly_report
            : typeof nestedFunctions?.monthly_report === 'boolean'
              ? nestedFunctions.monthly_report
              : effectiveFns.monthly_report,
      fee_reminder_enabled:
        typeof raw.fee_reminder_enabled === 'boolean'
          ? raw.fee_reminder_enabled
          : defaults.fee_reminder_enabled,
      fn_teacher_attendance:
        typeof raw.fn_teacher_attendance === 'boolean'
          ? raw.fn_teacher_attendance
          : typeof nestedFunctions?.teacher_attendance === 'boolean'
            ? nestedFunctions.teacher_attendance
            : effectiveFns.teacher_attendance,
      fn_student_attendance:
        typeof raw.fn_student_attendance === 'boolean'
          ? raw.fn_student_attendance
          : typeof nestedFunctions?.student_attendance === 'boolean'
            ? nestedFunctions.student_attendance
            : effectiveFns.student_attendance,
      fn_fees:
        typeof raw.fn_fees === 'boolean'
          ? raw.fn_fees
          : typeof nestedFunctions?.fees === 'boolean'
            ? nestedFunctions.fees
            : effectiveFns.fees,
      fn_announcements:
        typeof raw.fn_announcements === 'boolean'
          ? raw.fn_announcements
          : typeof nestedFunctions?.announcements === 'boolean'
            ? nestedFunctions.announcements
            : effectiveFns.announcements,
    };

    return { settings, loadedFromServer: loaded };
  } catch {
    return { settings: defaults, loadedFromServer: false };
  }
}

export function headSettingsToSchoolFunctions(s: HeadSchoolSettings): SchoolFunctions {
  return {
    teacher_attendance: s.fn_teacher_attendance,
    student_attendance: s.fn_student_attendance,
    fees: s.fn_fees,
    announcements: s.fn_announcements,
    absent_alert: s.absent_alert_enabled,
    monthly_report: s.monthly_report_enabled,
  };
}

export async function updateHeadFullSettings(
  session: HeadSession,
  settings: HeadSchoolSettings
): Promise<HeadResult<null>> {
  const payload = {
    school_name: settings.school_name.trim(),
    timezone: settings.timezone.trim(),
    send_time: settings.send_time,
    reminder_after_minutes: Math.max(0, Math.round(settings.reminder_after_minutes)),
    reminder_minutes: Math.max(0, Math.round(settings.reminder_after_minutes)),
    cutoff_time: settings.cutoff_time,
    keep_no_reply: settings.keep_no_reply,
    no_reply_stays_no_reply: settings.keep_no_reply,
    student_marking_start: settings.student_marking_start || null,
    student_marking_end: settings.student_marking_end || null,
    cover_mode: settings.cover_mode,
    cover_fallback: settings.cover_fallback,
    half_leave_requires_approval: settings.half_leave_requires_approval,
    vacation_start: settings.vacation_start || null,
    vacation_end: settings.vacation_end || null,
    vacation_message: settings.vacation_message?.trim() || null,
    vacation_attendance_required: settings.vacation_attendance_required,
    paper_start: settings.paper_start || null,
    paper_end: settings.paper_end || null,
    paper_periods: Math.min(4, Math.max(1, Math.round(settings.paper_periods))),
    paper_system_generated: settings.paper_system_generated,
    leave_receiver: settings.leave_receiver,
    leave_max_days: Math.max(1, Math.round(settings.leave_max_days)),
    leave_approval_required: settings.leave_approval_required,
    absent_alert_enabled: settings.absent_alert_enabled,
    monthly_report_enabled: settings.monthly_report_enabled,
    fee_reminder_enabled: settings.fee_reminder_enabled,
    fn_teacher_attendance: settings.fn_teacher_attendance,
    fn_student_attendance: settings.fn_student_attendance,
    fn_fees: settings.fn_fees,
    fn_announcements: settings.fn_announcements,
  };
  const res = await callHeadAction<null>(
    'head_update_settings',
    session,
    payload,
    'Could not save school settings.'
  );
  if (!res.ok) return res as HeadResult<null>;
  if (settings.timezone?.trim()) {
    saveSchoolTimezone(session.schoolId, settings.timezone.trim());
  }
  invalidateSchoolCache(session.schoolId);
  invalidateCachePrefix(`head:full_settings:${session.schoolId}`);
  return { ok: true, data: null };
}

export async function getHeadSettingsAndFunctions(
  session: HeadSession
): Promise<{
  settings: SchoolSettings;
  functions: SchoolFunctions;
  loadedFromServer: boolean;
}> {
  const full = await getHeadFullSettings(session);
  return {
    settings: {
      school_id: session.schoolId,
      send_time: full.settings.send_time,
      reminder_minutes: full.settings.reminder_after_minutes,
      cutoff_time: full.settings.cutoff_time,
      vacation_start: full.settings.vacation_start,
      vacation_end: full.settings.vacation_end,
      vacation_message: full.settings.vacation_message,
      vacation_attendance_required: full.settings.vacation_attendance_required,
      no_reply_stays_no_reply: full.settings.keep_no_reply,
    },
    functions: headSettingsToSchoolFunctions(full.settings),
    loadedFromServer: full.loadedFromServer,
  };
}

export async function updateHeadSettings(
  session: HeadSession,
  payload: {
    send_time: string;
    reminder_minutes: number;
    cutoff_time: string;
    no_reply_stays_no_reply: boolean;
    vacation_start: string | null;
    vacation_end: string | null;
    vacation_message: string | null;
    vacation_attendance_required: boolean;
  }
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_update_settings',
    session,
    payload,
    'Could not save school settings.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function updateHeadFunctions(
  session: HeadSession,
  payload: SchoolFunctions
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_update_functions',
    session,
    payload,
    'Could not save school feature settings.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

// ================================
// PART 2: TEACHER ACTIVATION CODES
// (Plaintext NEVER sent to server; SHA-256('act_code_v1:' + normalized) only!)
// ================================

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateActivationCodePlaintext(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export async function hashActivationCode(plaintext: string): Promise<string> {
  const normalized = plaintext.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const input = new TextEncoder().encode(`act_code_v1:${normalized}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function teacherCodesStorageKey(schoolId: string): string {
  return `teacher-activation-codes:${schoolId}`;
}

export function getCachedTeacherCodes(schoolId: string): Record<string, string> {
  try {
    const raw = sessionStorage.getItem(teacherCodesStorageKey(schoolId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function setCachedTeacherCode(schoolId: string, teacherId: string, code: string): void {
  try {
    const current = getCachedTeacherCodes(schoolId);
    current[teacherId] = code;
    sessionStorage.setItem(teacherCodesStorageKey(schoolId), JSON.stringify(current));
  } catch {
    // ignore storage quota errors
  }
}

export function removeCachedTeacherCode(schoolId: string, teacherId: string): void {
  try {
    const current = getCachedTeacherCodes(schoolId);
    delete current[teacherId];
    sessionStorage.setItem(teacherCodesStorageKey(schoolId), JSON.stringify(current));
  } catch {
    // ignore storage errors
  }
}

function teacherCodeStatusStorageKey(schoolId: string): string {
  return `teacher-activation-status:${schoolId}`;
}

export function getTeacherCodeStatuses(
  schoolId: string
): Record<string, 'code_ready' | 'no_code'> {
  try {
    const raw = localStorage.getItem(teacherCodeStatusStorageKey(schoolId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, 'code_ready' | 'no_code'> = {};
    Object.entries(parsed).forEach(([k, v]) => {
      if (v === 'code_ready' || v === 'no_code') out[k] = v;
    });
    return out;
  } catch {
    return {};
  }
}

export function setTeacherCodeStatus(
  schoolId: string,
  teacherId: string,
  status: 'code_ready' | 'no_code' | null
): void {
  try {
    const current = getTeacherCodeStatuses(schoolId);
    if (status === null) delete current[teacherId];
    else current[teacherId] = status;
    localStorage.setItem(teacherCodeStatusStorageKey(schoolId), JSON.stringify(current));
  } catch {
    // ignore storage quota errors
  }
}

export function clearLegacyTeacherCodeCache(schoolId: string): void {
  try {
    sessionStorage.removeItem(teacherCodesStorageKey(schoolId));
  } catch {
    // ignore storage errors
  }
}

export async function generateHeadTeacherActivationCode(
  session: HeadSession,
  teacherId: string,
  codeHash: string
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_generate_teacher_activation_code',
    session,
    { teacher_id: teacherId, code_hash: codeHash },
    'Could not generate activation code.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function revokeHeadTeacherActivationCode(
  session: HeadSession,
  teacherId: string
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_revoke_teacher_activation_code',
    session,
    { teacher_id: teacherId },
    'Could not revoke activation code.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

// ================================
// PART 2: STUDENT PARENT CODES & ROSTER ATTENDANCE
// ================================

export async function generateHeadStudentParentCode(
  session: HeadSession,
  studentId: string
): Promise<HeadResult<{ code: string }>> {
  const res = await callHeadAction<any>(
    'head_generate_student_parent_code',
    session,
    { student_id: studentId },
    'Could not generate parent code.'
  );
  if (!res.ok) return res as HeadResult<{ code: string }>;
  const r = res.row || {};
  const code = String(r.code ?? r.parent_code ?? r.activation_code ?? '').trim();
  if (!code) {
    return { ok: false, error: 'Server did not return a parent code.' };
  }
  return { ok: true, data: { code } };
}

export async function revokeHeadStudentParentCode(
  session: HeadSession,
  studentId: string
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_revoke_student_parent_code',
    session,
    { student_id: studentId },
    'Could not revoke parent code.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function getHeadStudentAttendance(
  session: HeadSession,
  classId: string,
  date: string
): Promise<HeadResult<HeadStudentAttendanceRoster>> {
  const res = await callHeadAction<any>(
    'head_get_student_attendance',
    session,
    { class_id: classId, date },
    'Could not load student attendance.'
  );
  if (!res.ok) return res as HeadResult<HeadStudentAttendanceRoster>;
  const r = res.row || {};
  const rawList = Array.isArray(r.students)
    ? r.students
    : Array.isArray(r.rows)
      ? r.rows
      : Array.isArray(res.raw)
        ? res.raw
        : [];
  const students: HeadStudentAttendanceRow[] = rawList
    .filter((st: any) => st && typeof st === 'object')
    .map((st: any) => {
      const s = String(st.status ?? '').toLowerCase();
      const status: HeadStudentAttendanceRow['status'] =
        s === 'present' || s === 'p'
          ? 'present'
          : s === 'absent' || s === 'a'
            ? 'absent'
            : s === 'late' || s === 'l'
              ? 'late'
              : 'unmarked';
      return {
        student_id: String(st.student_id ?? st.id ?? ''),
        student_name: String(st.student_name ?? st.name ?? 'Student'),
        roll_no: st.roll_no ? String(st.roll_no) : null,
        status,
      };
    })
    .filter((st: HeadStudentAttendanceRow) => Boolean(st.student_id));

  const countedPresent = students.filter((s) => s.status === 'present').length;
  const countedAbsent = students.filter((s) => s.status === 'absent').length;
  const countedLate = students.filter((s) => s.status === 'late').length;
  const countedUnmarked = students.filter((s) => s.status === 'unmarked').length;

  const present = firstFiniteNum(r.present_count, r.present) ?? countedPresent;
  const absent = firstFiniteNum(r.absent_count, r.absent) ?? countedAbsent;
  const late = firstFiniteNum(r.late_count, r.late) ?? countedLate;
  const explicitUnmarked = firstFiniteNum(
    r.unmarked_count,
    r.unmarked,
    r.not_marked,
    r.not_marked_count
  );
  const derivedUnmarked = Math.max(
    countedUnmarked,
    students.length - present - absent - late,
    0
  );
  const unmarked =
    explicitUnmarked !== undefined &&
    (explicitUnmarked > 0 || present + absent + late >= students.length)
      ? Math.max(0, Math.round(explicitUnmarked))
      : Math.max(0, Math.round(derivedUnmarked));

  return {
    ok: true,
    data: {
      class_id: classId,
      date,
      present_count: present,
      absent_count: absent,
      late_count: late,
      unmarked_count: unmarked,
      students,
    },
  };
}

// ================================
// PART 2: SUBJECTS & WHO TEACHES WHAT
// ================================

export async function getHeadSubjects(
  session: HeadSession,
  options?: { force?: boolean }
): Promise<HeadResult<HeadSubjectItem[]>> {
  return fetchDeduped(
    `${headScope(session)}:subjects`,
    () => fetchHeadSubjectsInternal(session),
    { ttlMs: 60_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

async function fetchHeadSubjectsInternal(
  session: HeadSession
): Promise<HeadResult<HeadSubjectItem[]>> {
  const res = await callHeadAction<any>(
    'head_get_subjects',
    session,
    {},
    'Could not load subjects.'
  );
  if (!res.ok) return res as HeadResult<HeadSubjectItem[]>;
  const rawList = Array.isArray(res.raw)
    ? res.raw
    : Array.isArray(res.row?.subjects)
      ? res.row.subjects
      : Array.isArray(res.row?.items)
        ? res.row.items
        : [];
  const subjects: HeadSubjectItem[] = rawList
    .filter((s: any) => s && typeof s === 'object')
    .map((s: any) => ({
      id: String(s.id ?? s.subject_id ?? ''),
      name: String(s.name ?? s.subject_name ?? '').trim(),
    }))
    .filter((s: HeadSubjectItem) => Boolean(s.id) && Boolean(s.name));
  return { ok: true, data: subjects };
}

export async function upsertHeadSubject(
  session: HeadSession,
  payload: { id?: string; name: string }
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_upsert_subject',
    session,
    payload,
    payload.id ? 'Could not update subject.' : 'Could not add subject.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function deleteHeadSubject(
  session: HeadSession,
  subjectId: string
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_delete_subject',
    session,
    { subject_id: subjectId },
    'Could not delete subject.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function getHeadTeacherSubjects(
  session: HeadSession,
  classId?: string
): Promise<HeadResult<HeadTeacherSubjectItem[]>> {
  const res = await callHeadAction<any>(
    'head_get_teacher_subjects',
    session,
    classId ? { class_id: classId } : {},
    'Could not load subject assignments.'
  );
  if (!res.ok) return res as HeadResult<HeadTeacherSubjectItem[]>;
  const rawList = Array.isArray(res.raw)
    ? res.raw
    : Array.isArray(res.row?.assignments)
      ? res.row.assignments
      : Array.isArray(res.row?.teacher_subjects)
        ? res.row.teacher_subjects
        : Array.isArray(res.row?.items)
          ? res.row.items
          : [];
  const items: HeadTeacherSubjectItem[] = rawList
    .filter((a: any) => a && typeof a === 'object')
    .map((a: any) => ({
      id: String(a.id ?? ''),
      class_id: String(a.class_id ?? classId ?? ''),
      class_name: a.class_name ? String(a.class_name) : undefined,
      subject_id: String(a.subject_id ?? ''),
      subject_name: a.subject_name ? String(a.subject_name) : undefined,
      teacher_id: String(a.teacher_id ?? ''),
      teacher_name: a.teacher_name ? String(a.teacher_name) : undefined,
    }))
    .filter((a: HeadTeacherSubjectItem) => Boolean(a.id) && Boolean(a.subject_id) && Boolean(a.teacher_id));
  return { ok: true, data: items };
}

export async function assignHeadTeacherSubject(
  session: HeadSession,
  payload: { class_id: string; subject_id: string; teacher_id: string }
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_assign_teacher_subject',
    session,
    payload,
    'Could not assign teacher to subject.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function removeHeadTeacherSubject(
  session: HeadSession,
  assignmentId: string
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_remove_teacher_subject',
    session,
    { id: assignmentId },
    'Could not remove assignment.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

// ================================
// PART 2: PERIODS, TIMETABLE EDITOR, COVERS & PAPER TIMETABLE
// ================================

export function buildDefaultPeriods(count = 6): HeadPeriodTiming[] {
  const safeCount = Math.min(12, Math.max(1, Math.round(count)));
  const rows: HeadPeriodTiming[] = [];
  let minutes = 8 * 60;
  for (let i = 1; i <= safeCount; i += 1) {
    const startH = String(Math.floor(minutes / 60) % 24).padStart(2, '0');
    const startM = String(minutes % 60).padStart(2, '0');
    minutes += 45;
    const endH = String(Math.floor(minutes / 60) % 24).padStart(2, '0');
    const endM = String(minutes % 60).padStart(2, '0');
    rows.push({
      period_number: i,
      start_time: `${startH}:${startM}`,
      end_time: `${endH}:${endM}`,
    });
  }
  return rows;
}

export async function getHeadPeriods(
  session: HeadSession,
  options?: { force?: boolean }
): Promise<HeadResult<HeadPeriodTiming[]>> {
  return fetchDeduped(
    `${headScope(session)}:periods`,
    () => fetchHeadPeriodsInternal(session),
    { ttlMs: 60_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

async function fetchHeadPeriodsInternal(
  session: HeadSession
): Promise<HeadResult<HeadPeriodTiming[]>> {
  const res = await callHeadAction<any>(
    'head_get_periods',
    session,
    {},
    'Could not load period timings.'
  );
  if (!res.ok) return res as HeadResult<HeadPeriodTiming[]>;
  const rawList = Array.isArray(res.raw)
    ? res.raw
    : Array.isArray(res.row?.periods)
      ? res.row.periods
      : Array.isArray(res.row?.items)
        ? res.row.items
        : [];
  const periods: HeadPeriodTiming[] = rawList
    .filter((p: any) => p && typeof p === 'object')
    .map((p: any, idx: number) => ({
      period_number: Math.max(1, Math.round(toNum(p.period_number ?? p.period_no, idx + 1))),
      start_time: String(p.start_time ?? '08:00').slice(0, 5),
      end_time: String(p.end_time ?? '08:45').slice(0, 5),
    }))
    .sort((a: HeadPeriodTiming, b: HeadPeriodTiming) => a.period_number - b.period_number);
  return { ok: true, data: periods };
}

export async function saveHeadPeriods(
  session: HeadSession,
  periods: HeadPeriodTiming[]
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_save_periods',
    session,
    { periods },
    'Could not save period timings.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function getHeadTimetableEditor(
  session: HeadSession,
  classId: string,
  weekday: number
): Promise<HeadResult<HeadTimetableEditorSlot[]>> {
  const res = await callHeadAction<any>(
    'head_get_timetable_editor',
    session,
    { class_id: classId, weekday },
    'Could not load timetable editor.'
  );
  if (!res.ok) return res as HeadResult<HeadTimetableEditorSlot[]>;
  const rawList = Array.isArray(res.raw)
    ? res.raw
    : Array.isArray(res.row?.entries)
      ? res.row.entries
      : Array.isArray(res.row?.slots)
        ? res.row.slots
        : Array.isArray(res.row?.items)
          ? res.row.items
          : [];
  const slots: HeadTimetableEditorSlot[] = rawList
    .filter((e: any) => e && typeof e === 'object' && e.is_active !== false && e.deleted_at == null)
    .map((e: any) => ({
      period_number: Math.max(1, Math.round(toNum(e.period_number ?? e.period_no, 1))),
      subject_id: e.subject_id ? String(e.subject_id) : null,
      teacher_id: e.teacher_id ? String(e.teacher_id) : null,
      subject_name: e.subject_name ? String(e.subject_name) : undefined,
      teacher_name: e.teacher_name ? String(e.teacher_name) : undefined,
    }));
  return { ok: true, data: slots };
}

export async function saveHeadTimetableDay(
  session: HeadSession,
  payload: {
    class_id: string;
    weekday: number;
    entries: { period_number: number; subject_id: string | null; teacher_id: string | null }[];
  }
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_save_timetable_day',
    session,
    payload,
    'Could not save timetable day.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function setHeadCover(
  session: HeadSession,
  payload: {
    date: string;
    class_id: string;
    period_number: number;
    cover_teacher_id: string | null;
    original_teacher_id?: string | null;
    status?: 'covered' | 'uncovered' | 'original';
    action?: 'set' | 'uncovered' | 'revert';
  }
): Promise<HeadResult<null>> {
  const modeStatus =
    payload.status ?? (payload.cover_teacher_id ? 'covered' : 'original');
  const modeAction =
    payload.action ?? (payload.cover_teacher_id ? 'set' : 'revert');
  const res = await callHeadAction<null>(
    'head_set_cover',
    session,
    {
      date: payload.date,
      class_id: payload.class_id,
      period_number: payload.period_number,
      period_no: payload.period_number,
      cover_teacher_id: payload.cover_teacher_id,
      covering_teacher_id: payload.cover_teacher_id,
      ...(payload.original_teacher_id ? { original_teacher_id: payload.original_teacher_id } : {}),
      status: modeStatus,
      action: modeAction,
    },
    'Could not save cover arrangement.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

export async function getHeadPaperTimetable(
  session: HeadSession,
  date: string
): Promise<HeadResult<HeadPaperTimetableData>> {
  const res = await callHeadAction<any>(
    'head_get_paper_timetable',
    session,
    { date },
    'Could not load paper timetable.'
  );
  if (!res.ok) return res as HeadResult<HeadPaperTimetableData>;
  const r = res.row || {};
  const mapCells = (arr: any): HeadPaperGridCell[] =>
    Array.isArray(arr)
      ? arr
          .filter((c: any) => c && typeof c === 'object')
          .map((c: any) => ({
            class_id: String(c.class_id ?? ''),
            period_number: Math.max(1, Math.min(4, Math.round(toNum(c.period_number ?? c.period_no, 1)))),
            teacher_id: c.teacher_id ? String(c.teacher_id) : null,
          }))
          .filter((c: HeadPaperGridCell) => Boolean(c.class_id))
      : [];
  return {
    ok: true,
    data: {
      date: String(r.date ?? date),
      paper_system_generated: r.paper_system_generated === true,
      paper_periods: Math.min(4, Math.max(1, Math.round(toNum(r.paper_periods, 2)))),
      class_off_ids: Array.isArray(r.class_off_ids)
        ? r.class_off_ids.map((id: any) => String(id)).filter(Boolean)
        : [],
      entries: mapCells(r.entries),
      default_entries: mapCells(r.default_entries),
    },
  };
}

export async function saveHeadPaperTimetable(
  session: HeadSession,
  payload: {
    date: string;
    class_off_ids: string[];
    entries: HeadPaperGridCell[];
    default_entries?: HeadPaperGridCell[];
  }
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_save_paper_timetable',
    session,
    payload,
    'Could not save paper timetable.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

// ================================
// PART 2: HALF LEAVES & WEEK ATTENDANCE
// ================================

export async function getHeadHalfLeaves(
  session: HeadSession,
  options?: { force?: boolean }
): Promise<HeadResult<HeadHalfLeaveItem[]>> {
  return fetchDeduped(
    `${headScope(session)}:half_leaves`,
    () => fetchHeadHalfLeavesInternal(session),
    { ttlMs: 30_000, force: options?.force, shouldCache: (r) => r.ok }
  );
}

async function fetchHeadHalfLeavesInternal(
  session: HeadSession
): Promise<HeadResult<HeadHalfLeaveItem[]>> {
  const res = await callHeadAction<any>(
    'head_get_half_leaves',
    session,
    {},
    'Could not load half-leave requests.'
  );
  if (!res.ok) return res as HeadResult<HeadHalfLeaveItem[]>;
  const rawList = Array.isArray(res.raw)
    ? res.raw
    : Array.isArray(res.row?.half_leaves)
      ? res.row.half_leaves
      : Array.isArray(res.row?.requests)
        ? res.row.requests
        : Array.isArray(res.row?.items)
          ? res.row.items
          : [];
  const items: HeadHalfLeaveItem[] = rawList
    .filter((h: any) => h && typeof h === 'object')
    .map((h: any) => ({
      id: String(h.id ?? ''),
      teacher_id: h.teacher_id ? String(h.teacher_id) : undefined,
      teacher_name: String(h.teacher_name ?? 'Teacher'),
      date: String(h.date ?? ''),
      reason: h.reason ? String(h.reason) : undefined,
      from_period: firstFiniteNum(h.from_period) ?? null,
      half_type: h.half_type ? String(h.half_type) : null,
      status: normalizeLeaveStatus(h.status),
      created_at: h.created_at ? String(h.created_at) : undefined,
    }))
    .filter((h: HeadHalfLeaveItem) => Boolean(h.id));
  return { ok: true, data: items };
}

export async function decideHeadHalfLeave(
  session: HeadSession,
  payload: { leave_id: string; approve: boolean }
): Promise<HeadResult<null>> {
  const res = await callHeadAction<null>(
    'head_decide_half_leave',
    session,
    payload,
    'Could not update half-leave request.'
  );
  if (!res.ok) return res as HeadResult<null>;
  return { ok: true, data: null };
}

function buildWeekDates(weekStart: string): string[] {
  const base = new Date(`${weekStart}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return [];
  const dates: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(base.getTime() + i * 86400000);
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

export async function getHeadAttendanceWeek(
  session: HeadSession,
  weekStart: string
): Promise<HeadResult<HeadAttendanceWeekData>> {
  const res = await callHeadAction<any>(
    'head_get_attendance_week',
    session,
    { week_start: weekStart },
    'Could not load weekly attendance.'
  );
  if (res.ok) {
    const r = res.row || {};
    const dates = Array.isArray(r.dates) && r.dates.length > 0
      ? r.dates.map((d: any) => String(d).slice(0, 10))
      : buildWeekDates(weekStart);
    const rawTeachers = Array.isArray(r.teachers) ? r.teachers : [];
    const teachers = rawTeachers
      .filter((t: any) => t && typeof t === 'object')
      .map((t: any) => {
        const rawDays = t.days && typeof t.days === 'object' ? t.days : {};
        const days: Record<string, AttendanceStatus> = {};
        dates.forEach((dt: string) => {
          const val = String(rawDays[dt] ?? 'pending').toLowerCase();
          days[dt] =
            val === 'present' || val === 'absent' || val === 'late' || val === 'no_reply'
              ? (val as AttendanceStatus)
              : 'pending';
        });
        return {
          teacher_id: String(t.teacher_id ?? t.id ?? ''),
          name: String(t.name ?? 'Teacher'),
          days,
        };
      })
      .filter((t: { teacher_id: string }) => Boolean(t.teacher_id));

    return { ok: true, data: { week_start: weekStart, dates, teachers } };
  }

  // Fallback: bounded 7 daily calls if head_get_attendance_week is not deployed yet
  if (res.notDeployed) {
    const dates = buildWeekDates(weekStart);
    const dailyResults = await Promise.all(
      dates.map((dt) => getHeadAttendance(session, dt))
    );
    const anyOk = dailyResults.some((r) => r.ok && r.data);
    if (!anyOk) {
      return {
        ok: false,
        notDeployed: true,
        error: 'Weekly attendance endpoint is not deployed on server yet.',
      };
    }
    const map = new Map<string, { teacher_id: string; name: string; days: Record<string, AttendanceStatus> }>();
    dailyResults.forEach((daily, idx) => {
      if (!daily.ok || !daily.data) return;
      const dt = dates[idx];
      daily.data.teachers.forEach((t) => {
        if (!map.has(t.id)) {
          map.set(t.id, { teacher_id: t.id, name: t.name, days: {} });
        }
        map.get(t.id)!.days[dt] = t.status;
      });
    });
    return {
      ok: true,
      data: {
        week_start: weekStart,
        dates,
        teachers: Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name)),
        derivedFromDaily: true,
      },
    };
  }

  return res as HeadResult<HeadAttendanceWeekData>;
}
