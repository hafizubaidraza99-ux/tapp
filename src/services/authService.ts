import {
  gatewayAction,
  gatewayRpc,
  isConnectionError,
  CONNECTION_ERROR_MESSAGE,
} from '../lib/supabase';
import { fetchDeduped, invalidateCachePrefix } from '../lib/requestCache';
import { TeacherSession } from '../types';
import { hashActivationCode } from '../utils/cryptoUtils';
import {
  getSavedSchoolTimezone,
  getSchoolDetails,
  isGenericSchoolName,
  isValidIanaTimezone,
  saveSchoolTimezone,
} from './schoolService';
import { extractFormattedWorkingDays } from '../utils/workingDays';

const SESSION_STORAGE_KEY = 'teacher_app_session';
const UNIFIED_AUTH_ERROR = 'Please check code / phone / PIN.';

function resolveSchoolTimezone(schoolId: string, rawTz?: string | null): string {
  const saved = getSavedSchoolTimezone(schoolId);
  if (isValidIanaTimezone(rawTz)) {
    const trimmed = rawTz.trim();
    if (trimmed.toUpperCase() === 'UTC' && saved && saved.toUpperCase() !== 'UTC') {
      return saved;
    }
    saveSchoolTimezone(schoolId, trimmed);
    return trimmed;
  }
  return saved || 'UTC';
}

/**
 * Normalizes phone numbers for matching (removes spaces, dashes, parentheses, leading plus)
 */
export function normalizePhone(phone: string): string {
  return phone.replace(/[\s\-\(\)\+]/g, '').trim();
}

/**
 * Join Flow:
 * Teacher enters:
 * 1. activation code (from principal)
 * 2. phone (entered by teacher)
 * 3. 4-digit PIN.
 *
 * Calls Supabase RPC: redeem_teacher_activation_code(p_code_hash, p_phone, p_pin)
 * - Hashes activation code using SHA256("act_code_v1:" + normalised code)
 * - Sends plain phone and plain PIN as RPC arguments (SQL hashes PIN with salted SHA-256)
 * - Returns 0 rows on any failure (unified error message)
 * - Never queries teachers or teacher_activation_codes tables directly
 */
export async function joinTeacherApp(params: {
  phone: string;
  pin: string;
  activationCode?: string;
}): Promise<{
  success: boolean;
  session?: TeacherSession;
  error?: string;
  activationCodeNotice?: string;
}> {
  if (!params.activationCode || !params.activationCode.trim()) {
    return { success: false, error: UNIFIED_AUTH_ERROR };
  }

  const phone = params.phone.trim();
  const pin = params.pin.trim();

  if (!phone || !/^\d{4}$/.test(pin)) {
    return { success: false, error: UNIFIED_AUTH_ERROR };
  }

  try {
    // 1. Hash the activation code using SHA256("act_code_v1:" + normalised code)
    const codeHash = await hashActivationCode(params.activationCode);

    // 2. Call SECURITY DEFINER RPC via gateway
    const { data, error } = await gatewayRpc('redeem_teacher_activation_code', {
      p_code_hash: codeHash,
      p_phone: phone,
      p_pin: pin,
    });

    if (isConnectionError(error)) {
      return { success: false, error: CONNECTION_ERROR_MESSAGE };
    }

    if (error || !data || !Array.isArray(data) || data.length === 0) {
      // Must not reveal whether phone, code, or PIN was wrong
      return { success: false, error: UNIFIED_AUTH_ERROR };
    }

    const row = data[0] as {
      teacher_id: string;
      school_id: string;
      teacher_name: string;
      school_name?: string;
      school_timezone?: string;
    };

    if (!row.teacher_id || !row.school_id) {
      return { success: false, error: UNIFIED_AUTH_ERROR };
    }

    const schoolName = row.school_name || 'School';
    const schoolTimezone = resolveSchoolTimezone(row.school_id, row.school_timezone);

    const remembered = getRememberedTeacher();
    const rememberedWorkingDays =
      remembered?.teacherId === row.teacher_id
        ? extractFormattedWorkingDays({ working_days: remembered.workingDays })
        : undefined;

    const session: TeacherSession = {
      teacherId: row.teacher_id,
      teacherName: row.teacher_name || 'Teacher',
      whatsappNumber: phone,
      schoolId: row.school_id,
      schoolName,
      schoolTimezone,
      isHeadTeacher: false,
      classId: undefined,
      loginTime: new Date().toISOString(),
      pin,
      workingDays: extractFormattedWorkingDays(row) || rememberedWorkingDays,
    };

    saveSession(session);
    saveRememberedTeacher(session);

    return {
      success: true,
      session,
    };
  } catch (err: any) {
    return {
      success: false,
      error: isConnectionError(err) ? CONNECTION_ERROR_MESSAGE : UNIFIED_AUTH_ERROR,
    };
  }
}

/**
 * PIN Login:
 * After Join, login is phone + PIN only.
 * Calls Supabase RPC: verify_teacher_pin(p_phone, p_pin)
 * - Returns 0 rows on any failure (unified error message)
 * - Never queries teachers table directly
 */
export async function loginWithPin(phone: string, pin: string): Promise<{
  success: boolean;
  session?: TeacherSession;
  error?: string;
}> {
  const cleanedPhone = phone.trim();
  const cleanedPin = pin.trim();

  if (!cleanedPhone || !/^\d{4}$/.test(cleanedPin)) {
    return { success: false, error: UNIFIED_AUTH_ERROR };
  }

  try {
    const { data, error } = await gatewayRpc('verify_teacher_pin', {
      p_phone: cleanedPhone,
      p_pin: cleanedPin,
    });

    if (isConnectionError(error)) {
      return { success: false, error: CONNECTION_ERROR_MESSAGE };
    }

    if (error || !data || !Array.isArray(data) || data.length === 0) {
      return { success: false, error: UNIFIED_AUTH_ERROR };
    }

    const row = data[0] as {
      teacher_id: string;
      school_id: string;
      teacher_name: string;
      school_name?: string;
      school_timezone?: string;
    };

    if (!row.teacher_id || !row.school_id) {
      return { success: false, error: UNIFIED_AUTH_ERROR };
    }

    const schoolName = row.school_name || 'School';
    const schoolTimezone = resolveSchoolTimezone(row.school_id, row.school_timezone);

    const remembered = getRememberedTeacher();
    const rememberedWorkingDays =
      remembered?.teacherId === row.teacher_id
        ? extractFormattedWorkingDays({ working_days: remembered.workingDays })
        : undefined;

    const session: TeacherSession = {
      teacherId: row.teacher_id,
      teacherName: row.teacher_name || 'Teacher',
      whatsappNumber: cleanedPhone,
      schoolId: row.school_id,
      schoolName,
      schoolTimezone,
      isHeadTeacher: false,
      classId: undefined,
      loginTime: new Date().toISOString(),
      pin: cleanedPin,
      workingDays: extractFormattedWorkingDays(row) || rememberedWorkingDays,
    };

    saveSession(session);
    saveRememberedTeacher(session);

    return {
      success: true,
      session,
    };
  } catch (err: any) {
    return {
      success: false,
      error: isConnectionError(err) ? CONNECTION_ERROR_MESSAGE : UNIFIED_AUTH_ERROR,
    };
  }
}

/**
 * Profile > Change PIN:
 * Calls Supabase RPC: change_teacher_pin(p_phone, p_old_pin, p_new_pin)
 */
export async function changeTeacherPin(params: {
  teacherId?: string;
  phone?: string;
  oldPin: string;
  newPin: string;
}): Promise<{
  success: boolean;
  error?: string;
}> {
  const cleanedOldPin = params.oldPin.trim();
  const cleanedNewPin = params.newPin.trim();

  if (!/^\d{4}$/.test(cleanedOldPin) || !/^\d{4}$/.test(cleanedNewPin)) {
    return { success: false, error: 'PIN must be exactly 4 digits.' };
  }

  const phone = (params.phone || getStoredSession()?.whatsappNumber || '').trim();
  if (!phone) {
    return { success: false, error: 'Could not resolve phone number for teacher.' };
  }

  try {
    const { data, error } = await gatewayRpc('change_teacher_pin', {
      p_phone: phone,
      p_old_pin: cleanedOldPin,
      p_new_pin: cleanedNewPin,
    });

    if (isConnectionError(error)) {
      return {
        success: false,
        error: CONNECTION_ERROR_MESSAGE,
      };
    }

    if (error || data !== true) {
      return {
        success: false,
        error: 'Current PIN is incorrect or could not be updated.',
      };
    }

    return { success: true };
  } catch (err: any) {
    return {
      success: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Current PIN is incorrect or could not be updated.',
    };
  }
}

/**
 * PIN-only login for returning teachers by teacher_id:
 * Calls Supabase RPC: verify_teacher_pin_by_id(p_teacher_id, p_pin)
 */
export async function loginWithPinById(teacherId: string, pin: string): Promise<{
  success: boolean;
  session?: TeacherSession;
  error?: string;
  reason?: string;
  attemptsLeft?: number;
  lockedUntil?: string;
}> {
  const cleanedPin = pin.trim();
  if (!/^\d{4}$/.test(cleanedPin)) {
    return { success: false, error: 'Please enter a 4-digit PIN.' };
  }

  try {
    const { data, error } = await gatewayRpc('verify_teacher_pin_by_id', {
      p_teacher_id: teacherId,
      p_pin: cleanedPin,
    });

    if (isConnectionError(error)) {
      return { success: false, error: CONNECTION_ERROR_MESSAGE };
    }

    if (error || !data || !Array.isArray(data) || data.length === 0) {
      return { success: false, error: 'Wrong PIN.' };
    }

    const row = data[0] as {
      out_success: boolean;
      out_reason: string;
      out_teacher_id: string;
      out_school_id: string;
      out_teacher_name: string;
      out_school_name: string;
      out_school_timezone: string;
      out_attempts_left?: number;
      out_locked_until?: string;
    };

    if (!row.out_success) {
      const reason = row.out_reason;
      if (reason === 'invalid_credentials') {
        const tries = row.out_attempts_left;
        const msg = tries !== undefined && tries !== null
          ? `Wrong PIN. ${tries} ${tries === 1 ? 'try' : 'tries'} left.`
          : 'Wrong PIN.';
        return { success: false, error: msg, reason, attemptsLeft: tries };
      }
      if (reason === 'locked') {
        const lockedUntil = row.out_locked_until;
        const timeStr = lockedUntil ? new Date(lockedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        const msg = timeStr ? `Account locked until ${timeStr}. Too many incorrect PIN attempts.` : 'Account locked due to too many incorrect PIN attempts.';
        return { success: false, error: msg, reason, lockedUntil };
      }
      return { success: false, error: 'Wrong PIN.', reason };
    }

    const remembered = getRememberedTeacher();
    const phone = remembered?.whatsappNumber || '';

    const serverWorkingDays = extractFormattedWorkingDays(row);
    const rememberedWorkingDays =
      remembered?.teacherId === row.out_teacher_id
        ? extractFormattedWorkingDays({ working_days: remembered.workingDays })
        : undefined;
    const serverHead =
      (row as any).out_is_head_teacher === true ||
      (row as any).is_head_teacher === true ||
      (row as any).is_class_head === true;
    const serverClassId =
      (row as any).out_class_id || (row as any).class_id
        ? String((row as any).out_class_id ?? (row as any).class_id)
        : undefined;

    const session: TeacherSession = {
      teacherId: row.out_teacher_id,
      teacherName: row.out_teacher_name || 'Teacher',
      whatsappNumber: phone,
      schoolId: row.out_school_id,
      schoolName: row.out_school_name || 'School',
      schoolTimezone: resolveSchoolTimezone(row.out_school_id, row.out_school_timezone),
      isHeadTeacher: serverHead || remembered?.isHeadTeacher || false,
      classId: serverClassId ?? remembered?.classId,
      loginTime: new Date().toISOString(),
      pin: cleanedPin,
      workingDays: serverWorkingDays || rememberedWorkingDays,
    };

    saveSession(session);
    saveRememberedTeacher(session);

    return { success: true, session };
  } catch (err: any) {
    return {
      success: false,
      error: isConnectionError(err) ? CONNECTION_ERROR_MESSAGE : 'Wrong PIN.',
    };
  }
}

export interface FreshTeacherProfile {
  ok: boolean;
  teacherName?: string;
  schoolName?: string;
  schoolTimezone?: string;
  workingDays?: string;
  hasWorkingDaysField?: boolean;
  isHeadTeacher?: boolean;
  classId?: string;
}

function hasExplicitWorkingDaysKey(source: unknown): boolean {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return false;
  const obj = source as Record<string, unknown>;
  const keys = [
    'out_working_days',
    'working_days',
    'out_work_days',
    'work_days',
    'out_workingDays',
    'workingDays',
    'out_teacher_working_days',
    'teacher_working_days',
    'working_day_list',
    'days',
    'out_days',
  ];
  return keys.some((k) => k in obj);
}

function getStoredMatchingHeadSession(schoolId?: string): {
  headId: string;
  schoolId: string;
  accessToken: string;
} | null {
  try {
    const rawHead = localStorage.getItem('head_app_session');
    if (rawHead) {
      const parsed = JSON.parse(rawHead);
      if (
        parsed?.accessToken &&
        parsed?.headId &&
        parsed?.schoolId &&
        (!schoolId || parsed.schoolId === schoolId)
      ) {
        return {
          headId: String(parsed.headId),
          schoolId: String(parsed.schoolId),
          accessToken: String(parsed.accessToken),
        };
      }
    }
    const rawAccounts = localStorage.getItem('amelina_saved_accounts');
    if (rawAccounts) {
      const list = JSON.parse(rawAccounts);
      if (Array.isArray(list)) {
        for (const acc of list) {
          const hs = acc?.headSession;
          if (
            acc?.role === 'head' &&
            hs?.accessToken &&
            hs?.headId &&
            hs?.schoolId &&
            (!schoolId || hs.schoolId === schoolId)
          ) {
            return {
              headId: String(hs.headId),
              schoolId: String(hs.schoolId),
              accessToken: String(hs.accessToken),
            };
          }
        }
      }
    }
  } catch {
    // Ignore storage parse errors
  }
  return null;
}

/**
 * Fetches fresh teacher profile metadata (working_days, school_name, school_timezone, head status)
 * directly from server RPCs with zero hardcoded Mon-Fri fallback.
 */
export async function fetchFreshTeacherProfile(
  params: {
    teacherId: string;
    phone?: string;
    pin: string;
    schoolId?: string;
  },
  options?: { force?: boolean }
): Promise<FreshTeacherProfile> {
  const teacherId = String(params.teacherId || '').trim();
  const phone = String(params.phone || '').trim();
  const pin = String(params.pin || '').trim();
  const schoolId = String(params.schoolId || '').trim();

  if (!pin || (!teacherId && !phone)) {
    return { ok: false };
  }

  const cacheKey = `teacher:profile:${teacherId || phone}`;
  if (options?.force) {
    invalidateCachePrefix(cacheKey);
  }

  return fetchDeduped(
    cacheKey,
    async () => {
      const [authRes, schoolRes] = await Promise.allSettled([
        phone
          ? gatewayRpc('verify_teacher_pin', { p_phone: phone, p_pin: pin })
          : gatewayRpc('verify_teacher_pin_by_id', { p_teacher_id: teacherId, p_pin: pin }),
        schoolId
          ? getSchoolDetails(schoolId, { force: options?.force })
          : Promise.resolve(null),
      ]);

      let row: Record<string, any> | null = null;
      if (authRes.status === 'fulfilled' && !authRes.value.error && Array.isArray(authRes.value.data)) {
        const first = authRes.value.data[0];
        if (first && typeof first === 'object') {
          if ('out_success' in first && !first.out_success) {
            row = null;
          } else {
            row = first as Record<string, any>;
          }
        }
      }

      if (!row && phone && teacherId) {
        try {
          const byIdRes = await gatewayRpc('verify_teacher_pin_by_id', {
            p_teacher_id: teacherId,
            p_pin: pin,
          });
          if (!byIdRes.error && Array.isArray(byIdRes.data) && byIdRes.data[0]?.out_success) {
            row = byIdRes.data[0] as Record<string, any>;
          }
        } catch {
          // Ignore fallback failure
        }
      }

      const resolvedSchoolId =
        String(row?.school_id ?? row?.out_school_id ?? schoolId ?? '').trim();

      const schoolData =
        schoolRes.status === 'fulfilled' ? schoolRes.value : null;

      let workingDays =
        extractFormattedWorkingDays(row) ||
        extractFormattedWorkingDays(schoolData?.settings);
      let hasWorkingDaysField =
        hasExplicitWorkingDaysKey(row) || hasExplicitWorkingDaysKey(schoolData?.settings);

      // get_my_half_leave includes out_working_days/working_days even when verify_teacher_pin omits it
      if (!workingDays && phone && pin) {
        try {
          const hlRes = await gatewayRpc('get_my_half_leave', {
            p_phone: phone,
            p_pin: pin,
          });
          if (!hlRes.error && hlRes.data) {
            const hlRow = Array.isArray(hlRes.data) ? hlRes.data[0] : hlRes.data;
            if (hlRow && typeof hlRow === 'object') {
              if (hasExplicitWorkingDaysKey(hlRow)) {
                hasWorkingDaysField = true;
              }
              const hlDays = extractFormattedWorkingDays(hlRow);
              if (hlDays) {
                workingDays = hlDays;
              }
            }
          }
        } catch {
          // Best-effort only
        }
      }

      const isTruthy = (v: unknown) => v === true || v === 'true' || v === 1 || v === '1';
      let isHeadTeacher: boolean | undefined =
        row &&
        (isTruthy(row.out_is_head_teacher) ||
          isTruthy(row.is_head_teacher) ||
          isTruthy(row.is_class_head))
          ? true
          : undefined;

      let classId: string | undefined =
        row && (row.out_class_id || row.class_id)
          ? String(row.out_class_id ?? row.class_id)
          : undefined;

      const rawTeacherName = String(
        row?.teacher_name ?? row?.out_teacher_name ?? ''
      ).trim();
      const rawSchoolName = String(
        row?.school_name ??
          row?.out_school_name ??
          schoolData?.school?.name ??
          ''
      ).trim();
      const rawTz = String(
        row?.school_timezone ??
          row?.out_school_timezone ??
          (schoolData?.timezoneFromServer ? schoolData.school?.timezone : '') ??
          ''
      ).trim();

      // If teacher RPC omitted working_days or head status and an authorized Head session for this same school exists on device,
      // opportunistically enrich from head_get_teachers & head_get_classes.
      if ((!workingDays || isHeadTeacher === undefined || !classId) && resolvedSchoolId && teacherId) {
        const headAuth = getStoredMatchingHeadSession(resolvedSchoolId);
        if (headAuth) {
          try {
            const [teachersResSettled, classesResSettled] = await Promise.allSettled([
              gatewayAction<any>('head_get_teachers', {
                school_id: headAuth.schoolId,
                head_id: headAuth.headId,
                access_token: headAuth.accessToken,
              }),
              isHeadTeacher === undefined
                ? gatewayAction<any>('head_get_classes', {
                    school_id: headAuth.schoolId,
                    head_id: headAuth.headId,
                    access_token: headAuth.accessToken,
                  })
                : Promise.resolve(null),
            ]);

            if (teachersResSettled.status === 'fulfilled' && teachersResSettled.value?.data) {
              const td = teachersResSettled.value.data;
              const rawList: any[] = Array.isArray(td)
                ? td
                : Array.isArray(td?.teachers)
                  ? td.teachers
                  : Array.isArray(td?.items)
                    ? td.items
                    : [];
              const match = rawList.find(
                (t) => t && String(t.id ?? t.teacher_id ?? '').trim() === teacherId
              );
              if (match) {
                if (hasExplicitWorkingDaysKey(match)) {
                  hasWorkingDaysField = true;
                }
                if (!workingDays) {
                  workingDays = extractFormattedWorkingDays(match);
                }
                if (
                  isTruthy(match.is_head_teacher) ||
                  isTruthy(match.is_class_head) ||
                  isTruthy(match.is_head)
                ) {
                  isHeadTeacher = true;
                }
                if (!classId && match.class_id) {
                  classId = String(match.class_id);
                }
              }
            }

            if (
              isHeadTeacher === undefined &&
              classesResSettled.status === 'fulfilled' &&
              classesResSettled.value?.data
            ) {
              const cd = classesResSettled.value.data;
              const classList: any[] = Array.isArray(cd)
                ? cd
                : Array.isArray(cd?.classes)
                  ? cd.classes
                  : Array.isArray(cd?.items)
                    ? cd.items
                    : [];
              const headCls = classList.find(
                (c) => c && String(c.head_teacher_id ?? '').trim() === teacherId
              );
              if (headCls) {
                isHeadTeacher = true;
                if (!classId && (headCls.id || headCls.class_id)) {
                  classId = String(headCls.id ?? headCls.class_id);
                }
              }
            }
          } catch {
            // Best-effort only
          }
        }
      }

      const schoolName =
        rawSchoolName && !isGenericSchoolName(rawSchoolName) ? rawSchoolName : undefined;
      const schoolTimezone = resolvedSchoolId
        ? resolveSchoolTimezone(resolvedSchoolId, rawTz || undefined)
        : isValidIanaTimezone(rawTz)
          ? rawTz
          : undefined;

      return {
        ok: Boolean(row || schoolData?.loadedFromServer || workingDays),
        ...(rawTeacherName ? { teacherName: rawTeacherName } : {}),
        ...(schoolName ? { schoolName } : {}),
        ...(schoolTimezone ? { schoolTimezone } : {}),
        ...(workingDays ? { workingDays } : {}),
        ...(hasWorkingDaysField ? { hasWorkingDaysField: true } : {}),
        ...(isHeadTeacher !== undefined ? { isHeadTeacher } : {}),
        ...(classId ? { classId } : {}),
      };
    },
    { ttlMs: 5000, force: options?.force }
  );
}

const REMEMBERED_TEACHER_KEY = 'teacher_app_remembered_teacher';

export function saveRememberedTeacher(session: TeacherSession): void {
  try {
    localStorage.setItem(REMEMBERED_TEACHER_KEY, JSON.stringify(session));
  } catch (e) {
    console.warn('Could not save remembered teacher to localStorage', e);
  }
}

export function getRememberedTeacher(): TeacherSession | null {
  try {
    const data = localStorage.getItem(REMEMBERED_TEACHER_KEY);
    if (data) {
      return JSON.parse(data);
    }
    const sessionData = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (sessionData) {
      const parsed = JSON.parse(sessionData);
      saveRememberedTeacher(parsed);
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearRememberedTeacher(): void {
  try {
    localStorage.removeItem(REMEMBERED_TEACHER_KEY);
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch (e) {
    console.warn('Could not clear remembered teacher', e);
  }
}

export function saveSession(session: TeacherSession): void {
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch (e) {
    console.warn('Could not save session to sessionStorage', e);
  }
}

export function getStoredSession(): TeacherSession | null {
  try {
    const data = sessionStorage.getItem(SESSION_STORAGE_KEY);
    return data ? JSON.parse(data) : null;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch (e) {
    console.warn('Could not clear session', e);
  }
}
