import { gatewayRpc, isConnectionError, CONNECTION_ERROR_MESSAGE } from '../lib/supabase';
import {
  AnnouncementItem,
  ChildAttendanceRow,
  ChildFeeChallan,
  ParentChild,
  ParentFeeStatus,
  ParentSession,
  RememberedParent,
  StudentAttendanceStatus,
} from '../types';
import { hashParentCode, normalizeParentCode } from '../utils/cryptoUtils';

export const PARENT_SESSION_STORAGE_KEY = 'parent_app_session';
export const REMEMBERED_PARENT_STORAGE_KEY = 'parent_app_remembered_parent';

const PARENT_JOIN_ERROR = 'Please check the code, phone number and PIN.';

function extractFirstRow(data: unknown): Record<string, any> | null {
  if (Array.isArray(data)) {
    return data.length > 0 && data[0] && typeof data[0] === 'object' ? (data[0] as Record<string, any>) : null;
  }
  if (data && typeof data === 'object') {
    return data as Record<string, any>;
  }
  return null;
}

export function saveParentSession(session: ParentSession): void {
  try {
    sessionStorage.setItem(PARENT_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch (e) {
    console.warn('Could not save parent session to sessionStorage', e);
  }
}

export function getStoredParentSession(): ParentSession | null {
  try {
    const raw = sessionStorage.getItem(PARENT_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.parent_id || !parsed.school_id || !parsed.pin) {
      return null;
    }
    return parsed as ParentSession;
  } catch {
    return null;
  }
}

export function clearParentSession(): void {
  try {
    sessionStorage.removeItem(PARENT_SESSION_STORAGE_KEY);
  } catch (e) {
    console.warn('Could not clear parent session', e);
  }
}

export function saveRememberedParent(parent: RememberedParent): void {
  try {
    localStorage.setItem(REMEMBERED_PARENT_STORAGE_KEY, JSON.stringify(parent));
  } catch (e) {
    console.warn('Could not save remembered parent to localStorage', e);
  }
}

export function getRememberedParent(): RememberedParent | null {
  try {
    const raw = localStorage.getItem(REMEMBERED_PARENT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.parent_id && parsed.school_id) {
        return parsed as RememberedParent;
      }
    }
    const sess = getStoredParentSession();
    if (sess) {
      const remembered: RememberedParent = {
        parent_id: sess.parent_id,
        school_id: sess.school_id,
        school_name: sess.school_name || 'School',
        ...(sess.phone ? { phone: sess.phone } : {}),
      };
      saveRememberedParent(remembered);
      return remembered;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearRememberedParent(): void {
  try {
    localStorage.removeItem(REMEMBERED_PARENT_STORAGE_KEY);
    sessionStorage.removeItem(PARENT_SESSION_STORAGE_KEY);
  } catch (e) {
    console.warn('Could not clear remembered parent', e);
  }
}

/**
 * First-time Parent Join (or linking another child):
 * Hashes parent code as sha256 hex of 'act_code_v1:' + code uppercased with non-alphanumeric removed.
 * Calls RPC redeem_student_parent_code({ p_code_hash, p_phone, p_pin }).
 */
export async function joinParentApp(params: {
  code: string;
  phone: string;
  pin: string;
}): Promise<{
  success: boolean;
  session?: ParentSession;
  error?: string;
}> {
  const normalizedCode = normalizeParentCode(params.code);
  const phone = params.phone.trim();
  const pin = params.pin.trim();

  if (!normalizedCode || !phone || !/^\d{4}$/.test(pin)) {
    return { success: false, error: PARENT_JOIN_ERROR };
  }

  try {
    const codeHash = await hashParentCode(params.code);
    const { data, error } = await gatewayRpc('redeem_student_parent_code', {
      p_code_hash: codeHash,
      p_phone: phone,
      p_pin: pin,
    });

    if (isConnectionError(error)) {
      return { success: false, error: CONNECTION_ERROR_MESSAGE };
    }

    const row = extractFirstRow(data);
    if (error || !row || row.out_success !== true) {
      return { success: false, error: PARENT_JOIN_ERROR };
    }

    const parentId = String(row.out_parent_id ?? row.parent_id ?? '');
    const schoolId = String(row.out_school_id ?? row.school_id ?? '');
    if (!parentId || !schoolId) {
      return { success: false, error: PARENT_JOIN_ERROR };
    }

    const schoolName = String(row.out_school_name ?? row.school_name ?? 'School');

    const session: ParentSession = {
      parent_id: parentId,
      school_id: schoolId,
      school_name: schoolName,
      pin,
      phone,
    };

    const remembered: RememberedParent = {
      parent_id: parentId,
      school_id: schoolId,
      school_name: schoolName,
      phone,
    };

    saveParentSession(session);
    saveRememberedParent(remembered);

    return { success: true, session };
  } catch (err: any) {
    return {
      success: false,
      error: isConnectionError(err) ? CONNECTION_ERROR_MESSAGE : PARENT_JOIN_ERROR,
    };
  }
}

function handleParentPinResponse(
  data: unknown,
  error: any,
  pin: string,
  fallback?: { parent_id?: string; school_id?: string; school_name?: string; phone?: string }
): {
  success: boolean;
  session?: ParentSession;
  error?: string;
  reason?: string;
  attemptsLeft?: number;
  lockedUntil?: string;
} {
  if (isConnectionError(error)) {
    return { success: false, error: CONNECTION_ERROR_MESSAGE };
  }

  const row = extractFirstRow(data);
  if (error || !row) {
    return { success: false, error: 'Wrong PIN.' };
  }

  const isSuccess = row.out_success === true;
  if (!isSuccess) {
    const reason = String(row.out_reason ?? row.reason ?? '');
    if (reason === 'invalid_credentials') {
      const triesRaw = row.out_attempts_left ?? row.attempts_left;
      const tries = triesRaw !== undefined && triesRaw !== null ? Number(triesRaw) : undefined;
      const msg =
        tries !== undefined && !Number.isNaN(tries)
          ? `Wrong PIN. ${tries} ${tries === 1 ? 'try' : 'tries'} left.`
          : 'Wrong PIN.';
      return { success: false, error: msg, reason, attemptsLeft: tries };
    }
    if (reason === 'locked') {
      const lockedUntil = row.out_locked_until ?? row.locked_until;
      const timeStr = lockedUntil
        ? new Date(lockedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : '';
      const msg = timeStr
        ? `Account locked until ${timeStr}. Too many incorrect PIN attempts.`
        : 'Account locked due to too many incorrect PIN attempts.';
      return { success: false, error: msg, reason, lockedUntil };
    }
    return { success: false, error: 'Wrong PIN.', reason };
  }

  const parentId = String(row.out_parent_id ?? row.parent_id ?? fallback?.parent_id ?? '');
  const schoolId = String(row.out_school_id ?? row.school_id ?? fallback?.school_id ?? '');
  if (!parentId || !schoolId) {
    return { success: false, error: 'Wrong PIN.' };
  }

  const schoolName = String(
    row.out_school_name ?? row.school_name ?? fallback?.school_name ?? 'School'
  );
  const phone = fallback?.phone || (row.out_phone ? String(row.out_phone) : undefined);

  const session: ParentSession = {
    parent_id: parentId,
    school_id: schoolId,
    school_name: schoolName,
    pin,
    ...(phone ? { phone } : {}),
  };

  const remembered: RememberedParent = {
    parent_id: parentId,
    school_id: schoolId,
    school_name: schoolName,
    ...(phone ? { phone } : {}),
  };

  saveParentSession(session);
  saveRememberedParent(remembered);

  return { success: true, session };
}

/**
 * Returning parent PIN login by parent_id:
 * Calls RPC verify_parent_pin_by_id({ p_parent_id, p_pin }).
 */
export async function loginParentWithPinById(
  parentId: string,
  pin: string
): Promise<{
  success: boolean;
  session?: ParentSession;
  error?: string;
  reason?: string;
  attemptsLeft?: number;
  lockedUntil?: string;
}> {
  const cleanedPin = pin.trim();
  if (!/^\d{4}$/.test(cleanedPin)) {
    return { success: false, error: 'Please enter a 4-digit PIN.' };
  }

  const remembered = getRememberedParent();

  try {
    const { data, error } = await gatewayRpc('verify_parent_pin_by_id', {
      p_parent_id: parentId,
      p_pin: cleanedPin,
    });

    return handleParentPinResponse(data, error, cleanedPin, {
      parent_id: parentId,
      school_id: remembered?.school_id,
      school_name: remembered?.school_name,
      phone: remembered?.phone,
    });
  } catch (err: any) {
    return {
      success: false,
      error: isConnectionError(err) ? CONNECTION_ERROR_MESSAGE : 'Wrong PIN.',
    };
  }
}

/**
 * Unremembered parent PIN login by phone + PIN:
 * Calls RPC verify_parent_pin({ p_phone, p_pin }).
 */
export async function loginParentWithPin(
  phone: string,
  pin: string
): Promise<{
  success: boolean;
  session?: ParentSession;
  error?: string;
  reason?: string;
  attemptsLeft?: number;
  lockedUntil?: string;
}> {
  const cleanedPhone = phone.trim();
  const cleanedPin = pin.trim();

  if (!cleanedPhone || !/^\d{4}$/.test(cleanedPin)) {
    return { success: false, error: 'Please enter your phone number and 4-digit PIN.' };
  }

  try {
    const { data, error } = await gatewayRpc('verify_parent_pin', {
      p_phone: cleanedPhone,
      p_pin: cleanedPin,
    });

    return handleParentPinResponse(data, error, cleanedPin, {
      phone: cleanedPhone,
    });
  } catch (err: any) {
    return {
      success: false,
      error: isConnectionError(err) ? CONNECTION_ERROR_MESSAGE : 'Wrong PIN.',
    };
  }
}

/**
 * Fetch linked children for the signed-in parent:
 * Calls RPC get_my_children({ p_parent_id, p_pin }).
 */
export async function getMyChildren(
  parentId: string,
  pin: string
): Promise<{
  children: ParentChild[];
  schoolName?: string;
  error?: string;
}> {
  if (!parentId || !pin) {
    return {
      children: [],
      error: 'Please sign in again to view attendance.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('get_my_children', {
      p_parent_id: parentId,
      p_pin: pin,
    });

    if (error) {
      return {
        children: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load your children. Please try again.',
      };
    }

    const rows = Array.isArray(data) ? data : [];
    const children: ParentChild[] = [];
    let schoolName: string | undefined;

    rows.forEach((row: any) => {
      if (!row || typeof row !== 'object') return;
      const studentId = String(row.out_student_id ?? row.student_id ?? row.id ?? '');
      if (!studentId) return;

      const rowSchoolName = row.out_school_name ?? row.school_name;
      if (!schoolName && rowSchoolName) {
        schoolName = String(rowSchoolName);
      }

      children.push({
        student_id: studentId,
        student_name: String(row.out_student_name ?? row.student_name ?? row.name ?? 'Student'),
        class_id: row.out_class_id ?? row.class_id ? String(row.out_class_id ?? row.class_id) : undefined,
        class_name: String(row.out_class_name ?? row.class_name ?? ''),
        roll_no: row.out_roll_no ?? row.roll_no ?? null,
        ...(rowSchoolName ? { school_name: String(rowSchoolName) } : {}),
      });
    });

    return { children, schoolName };
  } catch (err: any) {
    return {
      children: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load your children. Please try again.',
    };
  }
}

/**
 * Fetch attendance records for a specific child:
 * Calls RPC get_child_attendance({ p_parent_id, p_pin, p_student_id, p_limit: 60 }).
 */
export async function getChildAttendance(
  parentId: string,
  pin: string,
  studentId: string,
  limit: number = 60
): Promise<{
  records: ChildAttendanceRow[];
  error?: string;
}> {
  if (!parentId || !pin || !studentId) {
    return { records: [] };
  }

  try {
    const { data, error } = await gatewayRpc('get_child_attendance', {
      p_parent_id: parentId,
      p_pin: pin,
      p_student_id: studentId,
      p_limit: limit,
    });

    if (error) {
      return {
        records: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load attendance records. Please try again.',
      };
    }

    const rows = Array.isArray(data) ? data : [];
    const records: ChildAttendanceRow[] = [];

    rows.forEach((row: any) => {
      if (!row || typeof row !== 'object') return;
      const rawDate = row.out_date ?? row.date;
      const rawStatus = String(row.out_status ?? row.status ?? '').trim().toLowerCase();
      if (!rawDate) return;
      if (rawStatus !== 'present' && rawStatus !== 'absent' && rawStatus !== 'late') return;

      records.push({
        date: String(rawDate).slice(0, 10),
        status: rawStatus as StudentAttendanceStatus,
      });
    });

    records.sort((a, b) => b.date.localeCompare(a.date));

    return { records };
  } catch (err: any) {
    return {
      records: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load attendance records. Please try again.',
    };
  }
}

function normalizeFeeStatus(raw: unknown): ParentFeeStatus {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'paid') return 'paid';
  if (val === 'parent_done') return 'parent_done';
  return 'pending';
}

/**
 * Fetch fee challans for a specific child:
 * Calls RPC get_my_child_fees({ p_parent_id, p_pin, p_student_id }).
 */
export async function getMyChildFees(
  session: ParentSession,
  studentId: string
): Promise<{
  challans: ChildFeeChallan[];
  error?: string;
  isConnectionError?: boolean;
}> {
  if (!session?.parent_id || !session?.pin || !studentId) {
    return { challans: [] };
  }

  try {
    const { data, error } = await gatewayRpc('get_my_child_fees', {
      p_parent_id: session.parent_id,
      p_pin: session.pin,
      p_student_id: studentId,
    });

    if (error) {
      const connErr = isConnectionError(error);
      return {
        challans: [],
        error: connErr
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load fee details. Please try again.',
        isConnectionError: connErr,
      };
    }

    const rows = Array.isArray(data) ? data : [];
    const challans: ChildFeeChallan[] = [];

    rows.forEach((row: any) => {
      if (!row || typeof row !== 'object') return;
      const challanId = String(row.out_challan_id ?? row.challan_id ?? row.id ?? '').trim();
      if (!challanId) return;

      const rawMonth = String(row.out_month ?? row.month ?? '').trim();
      const rawAmount = row.out_amount ?? row.amount ?? '';
      const rawDueDay = row.out_due_day ?? row.due_day ?? null;

      challans.push({
        challan_id: challanId,
        month: rawMonth ? rawMonth.slice(0, 7) : '',
        amount: rawAmount,
        challan_no: String(row.out_challan_no ?? row.challan_no ?? '').trim(),
        status: normalizeFeeStatus(row.out_status ?? row.status),
        due_day: rawDueDay === '' ? null : rawDueDay,
        title: String(row.out_title ?? row.title ?? '').trim(),
        note: String(row.out_note ?? row.note ?? '').trim(),
        payment_line: String(row.out_payment_line ?? row.payment_line ?? '').trim(),
        school_name: String(row.out_school_name ?? row.school_name ?? '').trim(),
        student_name: String(row.out_student_name ?? row.student_name ?? '').trim(),
        class_name: String(row.out_class_name ?? row.class_name ?? '').trim(),
      });
    });

    challans.sort((a, b) => b.month.localeCompare(a.month));

    return { challans };
  } catch (err: any) {
    const connErr = isConnectionError(err);
    return {
      challans: [],
      error: connErr
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load fee details. Please try again.',
      isConnectionError: connErr,
    };
  }
}

/**
 * Mark a fee challan as Done (paid by parent, awaiting school confirmation):
 * Calls RPC parent_fee_done({ p_parent_id, p_pin, p_challan_id }).
 */
export async function parentFeeDone(
  session: ParentSession,
  challanId: string
): Promise<{
  success: boolean;
  status?: ParentFeeStatus;
  error?: string;
  isConnectionError?: boolean;
}> {
  if (!session?.parent_id || !session?.pin || !challanId) {
    return {
      success: false,
      error: 'Could not save. Please try again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('parent_fee_done', {
      p_parent_id: session.parent_id,
      p_pin: session.pin,
      p_challan_id: challanId,
    });

    if (error) {
      const connErr = isConnectionError(error);
      return {
        success: false,
        isConnectionError: connErr,
        error: connErr ? CONNECTION_ERROR_MESSAGE : 'Could not save. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!row || row.out_success !== true) {
      return {
        success: false,
        isConnectionError: false,
        error: 'Could not save. Please try again.',
      };
    }

    const returnedStatus = normalizeFeeStatus(row.out_status ?? row.status ?? 'parent_done');

    return {
      success: true,
      status: returnedStatus,
    };
  } catch (err: any) {
    const connErr = isConnectionError(err);
    return {
      success: false,
      isConnectionError: connErr,
      error: connErr ? CONNECTION_ERROR_MESSAGE : 'Could not save. Please try again.',
    };
  }
}

/**
 * Register a parent device push token:
 * Calls RPC register_parent_device_token({ p_parent_id, p_pin, p_token, p_platform: 'web' }).
 */
export async function registerParentDeviceToken(
  parentId: string,
  pin: string,
  token: string
): Promise<boolean> {
  if (!parentId || !pin || !token) {
    return false;
  }

  try {
    const { error } = await gatewayRpc('register_parent_device_token', {
      p_parent_id: parentId,
      p_pin: pin,
      p_token: token,
      p_platform: 'web',
    });

    if (error) {
      console.warn('Failed to register parent device token:', error);
      return false;
    }

    return true;
  } catch (err) {
    console.warn('Error registering parent device token:', err);
    return false;
  }
}

/**
 * Remove a parent device push token:
 * Calls RPC remove_parent_device_token({ p_parent_id, p_pin, p_token }).
 */
export async function removeParentDeviceToken(
  parentId: string,
  pin: string,
  token: string
): Promise<void> {
  if (!parentId || !pin || !token) {
    return;
  }

  try {
    const { error } = await gatewayRpc('remove_parent_device_token', {
      p_parent_id: parentId,
      p_pin: pin,
      p_token: token,
    });

    if (error) {
      console.warn('Failed to remove parent device token:', error);
    }
  } catch (err) {
    console.warn('Error removing parent device token:', err);
  }
}

/**
 * Fetch parent announcements:
 * Calls RPC get_parent_announcements({ p_parent_id, p_pin, p_limit: 20 }).
 */
export async function getParentAnnouncements(
  parentId: string,
  pin: string
): Promise<{ announcements: AnnouncementItem[] }> {
  if (!parentId || !pin) {
    return { announcements: [] };
  }

  try {
    const { data, error } = await gatewayRpc('get_parent_announcements', {
      p_parent_id: parentId,
      p_pin: pin,
      p_limit: 20,
    });

    if (error) {
      console.warn('Could not load parent announcements:', error);
      return { announcements: [] };
    }

    const rows = Array.isArray(data) ? data : [];
    const announcements: AnnouncementItem[] = [];

    rows.forEach((row: any) => {
      if (!row || typeof row !== 'object') return;
      const id = String(row.out_id ?? row.id ?? '').trim();
      const title = String(row.out_title ?? row.title ?? '').trim();
      const body = String(row.out_body ?? row.body ?? '').trim();
      const createdAt = String(row.out_created_at ?? row.created_at ?? '').trim();

      if (!title && !body) return;

      announcements.push({
        id: id || `${createdAt}-${title}`,
        title,
        body,
        created_at: createdAt,
      });
    });

    announcements.sort((a, b) => {
      const timeA = Date.parse(a.created_at);
      const timeB = Date.parse(b.created_at);
      if (!Number.isNaN(timeA) && !Number.isNaN(timeB)) {
        return timeB - timeA;
      }
      return b.created_at.localeCompare(a.created_at);
    });

    return { announcements };
  } catch (err) {
    console.warn('Error loading parent announcements:', err);
    return { announcements: [] };
  }
}



