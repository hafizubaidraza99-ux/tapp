import { gatewayRpc, isConnectionError, CONNECTION_ERROR_MESSAGE } from '../lib/supabase';
import { fetchDeduped, getCached, invalidateCachePrefix } from '../lib/requestCache';
import {
  AnnouncementItem,
  ApplyStudentLeaveResult,
  ChildAttendanceRow,
  ChildFeeChallan,
  FeeChallanExtraField,
  FeeChallanSection,
  LeaveApplicationStatus,
  ParentChild,
  ParentFeeStatus,
  ParentLeaveApplication,
  ParentLeaveApplicationsResult,
  ParentMonthlyReport,
  ParentMonthlyReportChild,
  ParentMonthlyReportFeeStatus,
  ParentSession,
  RememberedParent,
  StudentAttendanceStatus,
} from '../types';
import { hashParentCode, normalizeParentCode } from '../utils/cryptoUtils';
import { normalizeMonthKey } from '../utils/dateUtils';
import {
  getSavedSchoolName,
  getSchoolDetails,
  isGenericSchoolName,
  saveSchoolName,
} from './schoolService';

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

function extractSchoolNameFromRow(row: Record<string, any> | null | undefined): string {
  if (!row || typeof row !== 'object') return '';
  const candidates = [
    row.out_school_name,
    row.school_name,
    row.out_school?.name,
    row.school?.name,
    row.out_school_title,
    row.school_title,
    row.organization_name,
  ];
  for (const cand of candidates) {
    const trimmed = String(cand ?? '').trim();
    if (trimmed && !isGenericSchoolName(trimmed)) {
      return trimmed;
    }
  }
  return '';
}

async function resolveParentSchoolName(
  schoolId: string,
  ...candidates: Array<string | null | undefined>
): Promise<string> {
  for (const raw of candidates) {
    const trimmed = String(raw ?? '').trim();
    if (trimmed && !isGenericSchoolName(trimmed)) {
      if (schoolId) saveSchoolName(schoolId, trimmed);
      return trimmed;
    }
  }
  if (schoolId) {
    const cached = getSavedSchoolName(schoolId);
    if (cached && !isGenericSchoolName(cached)) {
      return cached;
    }
    const details = await getSchoolDetails(schoolId, { force: true }).catch(() => null);
    const serverName = String(details?.school?.name ?? '').trim();
    if (serverName && !isGenericSchoolName(serverName)) {
      saveSchoolName(schoolId, serverName);
      return serverName;
    }
  }
  return 'School';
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

    const schoolName = await resolveParentSchoolName(schoolId, extractSchoolNameFromRow(row));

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

  const rawNameCandidates = [
    extractSchoolNameFromRow(row),
    fallback?.school_name,
    getSavedSchoolName(schoolId),
  ];
  const schoolName =
    rawNameCandidates
      .map((v) => String(v ?? '').trim())
      .find((v) => v && !isGenericSchoolName(v)) || 'School';
  if (!isGenericSchoolName(schoolName)) {
    saveSchoolName(schoolId, schoolName);
  }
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

    const res = handleParentPinResponse(data, error, cleanedPin, {
      parent_id: parentId,
      school_id: remembered?.school_id,
      school_name: remembered?.school_name,
      phone: remembered?.phone,
    });
    if (res.success && res.session && isGenericSchoolName(res.session.school_name)) {
      const realName = await resolveParentSchoolName(res.session.school_id, res.session.school_name);
      if (!isGenericSchoolName(realName)) {
        res.session = { ...res.session, school_name: realName };
        saveParentSession(res.session);
        saveRememberedParent({
          parent_id: res.session.parent_id,
          school_id: res.session.school_id,
          school_name: realName,
          ...(res.session.phone ? { phone: res.session.phone } : {}),
        });
      }
    }
    return res;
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

    const res = handleParentPinResponse(data, error, cleanedPin, {
      phone: cleanedPhone,
    });
    if (res.success && res.session && isGenericSchoolName(res.session.school_name)) {
      const realName = await resolveParentSchoolName(res.session.school_id, res.session.school_name);
      if (!isGenericSchoolName(realName)) {
        res.session = { ...res.session, school_name: realName };
        saveParentSession(res.session);
        saveRememberedParent({
          parent_id: res.session.parent_id,
          school_id: res.session.school_id,
          school_name: realName,
          ...(res.session.phone ? { phone: res.session.phone } : {}),
        });
      }
    }
    return res;
  } catch (err: any) {
    return {
      success: false,
      error: isConnectionError(err) ? CONNECTION_ERROR_MESSAGE : 'Wrong PIN.',
    };
  }
}

function parentScope(parentId: string): string {
  return `parent:${parentId}`;
}

export function peekParentChildrenCache(
  parentId: string
): { children: ParentChild[]; schoolId?: string; schoolName?: string } | null {
  if (!parentId) return null;
  const hit = getCached<{
    children: ParentChild[];
    schoolId?: string;
    schoolName?: string;
    error?: string;
  }>(`${parentScope(parentId)}:children`);
  return hit && !hit.value.error ? hit.value : null;
}

export function peekParentChildAttendanceCache(
  parentId: string,
  studentId: string,
  limit: number = 60
): ChildAttendanceRow[] | null {
  if (!parentId || !studentId) return null;
  const hit = getCached<{ records: ChildAttendanceRow[]; error?: string }>(
    `${parentScope(parentId)}:attendance:${studentId}:${limit}`
  );
  return hit && !hit.value.error ? hit.value.records : null;
}

export function peekParentChildFeesCache(
  parentId: string,
  studentId: string
): ChildFeeChallan[] | null {
  if (!parentId || !studentId) return null;
  const hit = getCached<{ challans: ChildFeeChallan[]; error?: string }>(
    `${parentScope(parentId)}:fees:${studentId}`
  );
  return hit && !hit.value.error ? hit.value.challans : null;
}

/**
 * Fetch linked children for the signed-in parent:
 * Calls RPC get_my_children({ p_parent_id, p_pin }).
 */
export async function getMyChildren(
  parentId: string,
  pin: string,
  options?: { force?: boolean }
): Promise<{
  children: ParentChild[];
  schoolId?: string;
  schoolName?: string;
  error?: string;
}> {
  if (!parentId || !pin) {
    return {
      children: [],
      error: 'Please sign in again to view attendance.',
    };
  }

  return fetchDeduped(
    `${parentScope(parentId)}:children`,
    async () => {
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
    let schoolId: string | undefined;
    let schoolName: string | undefined;

    rows.forEach((row: any) => {
      if (!row || typeof row !== 'object') return;
      const studentId = String(row.out_student_id ?? row.student_id ?? row.id ?? '');
      if (!studentId) return;

      const rowSchoolIdRaw = row.out_school_id ?? row.school_id ?? row.school?.id;
      const rowSchoolId = rowSchoolIdRaw ? String(rowSchoolIdRaw).trim() : '';
      if (!schoolId && rowSchoolId) {
        schoolId = rowSchoolId;
      }

      const rowSchoolName = extractSchoolNameFromRow(row);
      if (!schoolName && rowSchoolName && !isGenericSchoolName(rowSchoolName)) {
        schoolName = rowSchoolName;
      }

      const rawHeadId =
        row.out_head_teacher_id ??
        row.head_teacher_id ??
        row.out_class_head_id ??
        row.class_head_id ??
        row.class_head_teacher_id ??
        row.class?.head_teacher_id;
      const headTeacherId = rawHeadId ? String(rawHeadId).trim() : undefined;
      const inlineRemark = extractReportRemark(row);

      children.push({
        student_id: studentId,
        student_name: String(row.out_student_name ?? row.student_name ?? row.name ?? 'Student'),
        class_id: row.out_class_id ?? row.class_id ? String(row.out_class_id ?? row.class_id) : undefined,
        class_name: String(row.out_class_name ?? row.class_name ?? ''),
        ...(headTeacherId ? { head_teacher_id: headTeacherId } : {}),
        ...(inlineRemark ? { remark: inlineRemark } : {}),
        roll_no: row.out_roll_no ?? row.roll_no ?? null,
        ...(rowSchoolId ? { school_id: rowSchoolId } : {}),
        ...(rowSchoolName && !isGenericSchoolName(rowSchoolName)
          ? { school_name: rowSchoolName }
          : {}),
      });
    });

    if (schoolId) {
      const resolved = await resolveParentSchoolName(schoolId, schoolName);
      if (!isGenericSchoolName(resolved)) {
        schoolName = resolved;
      }
    }

    return { children, schoolId, schoolName };
      } catch (err: any) {
        return {
          children: [],
          error: isConnectionError(err)
            ? CONNECTION_ERROR_MESSAGE
            : 'Could not load your children. Please try again.',
        };
      }
    },
    { ttlMs: 60_000, force: options?.force, shouldCache: (r) => !r.error }
  );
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

  return fetchDeduped(
    `${parentScope(parentId)}:attendance:${studentId}:${limit}`,
    async () => {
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
    },
    { ttlMs: 30_000, shouldCache: (r) => !r.error }
  );
}

function normalizeFeeStatus(raw: unknown): ParentFeeStatus {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'paid') return 'paid';
  if (val === 'parent_done') return 'parent_done';
  if (val === 'carried_forward') return 'carried_forward';
  return 'pending';
}

function normalizeFeeSections(raw: unknown): FeeChallanSection[] | null {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;

  const sections: FeeChallanSection[] = [];
  parsed.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const entry = item as Record<string, unknown>;
    const name = String(entry.name ?? '').trim();
    const rawAmt = entry.amount;
    if (!name && (rawAmt === null || rawAmt === undefined || String(rawAmt).trim() === '')) {
      return;
    }
    const amount =
      typeof rawAmt === 'number' || typeof rawAmt === 'string'
        ? rawAmt
        : rawAmt === null || rawAmt === undefined
          ? 0
          : String(rawAmt);
    sections.push({
      name: name || 'Fee',
      amount,
    });
  });

  return sections.length > 0 ? sections : null;
}

function normalizeFeeChallanExtraFields(raw: unknown): FeeChallanExtraField[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];

  const fields: FeeChallanExtraField[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const label =
      entry.label === null || entry.label === undefined ? '' : String(entry.label).trim();
    const value =
      entry.value === null || entry.value === undefined ? '' : String(entry.value).trim();
    if (!label || !value) continue;
    fields.push({ label, value });
    if (fields.length >= 10) break;
  }

  return fields;
}

function normalizePreviousDues(raw: unknown): number {
  if (raw === null || raw === undefined || String(raw).trim() === '') return 0;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num);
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

  return fetchDeduped(
    `${parentScope(session.parent_id)}:fees:${studentId}`,
    async () => {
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
      const normalizedMonth = normalizeMonthKey(rawMonth) || (rawMonth ? rawMonth.slice(0, 7) : '');

      challans.push({
        challan_id: challanId,
        month: normalizedMonth,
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
        sections: normalizeFeeSections(row.out_sections ?? row.sections),
        extra_fields: normalizeFeeChallanExtraFields(
          row.out_fee_challan_extra_fields ?? row.fee_challan_extra_fields
        ),
        previous_dues: normalizePreviousDues(row.out_previous_dues ?? row.previous_dues),
        paid_at: String(row.out_paid_at ?? row.paid_at ?? '').trim() || null,
        updated_at: String(row.out_updated_at ?? row.updated_at ?? '').trim() || null,
        created_at: String(row.out_created_at ?? row.created_at ?? '').trim() || null,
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
    },
    { ttlMs: 30_000, shouldCache: (r) => !r.error }
  );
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
    invalidateCachePrefix(`${parentScope(session.parent_id)}:fees:`);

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
 * Calls RPC get_parent_announcements({ p_parent_id, p_pin, p_limit: 30 }).
 */
export async function getParentAnnouncements(
  parentId: string,
  pin: string,
  limit: number = 30
): Promise<{ announcements: AnnouncementItem[] }> {
  if (!parentId || !pin) {
    return { announcements: [] };
  }

  return fetchDeduped(
    `${parentScope(parentId)}:announcements:${limit}`,
    async () => {
      try {
    const { data, error } = await gatewayRpc('get_parent_announcements', {
      p_parent_id: parentId,
      p_pin: pin,
      p_limit: limit,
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
    },
    { ttlMs: 45_000 }
  );
}

function normalizeMonthlyFeeStatus(raw: unknown): ParentMonthlyReportFeeStatus {
  if (raw === null || raw === undefined || raw === '') return null;
  const val = String(raw).trim().toLowerCase();
  if (val === 'paid') return 'paid';
  if (val === 'pending') return 'pending';
  if (val === 'parent_done') return 'parent_done';
  return null;
}

function extractRemarkString(val: unknown, targetMonth?: string, depth = 0): string | null {
  if (val === null || val === undefined || depth > 3) return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        const parsed = JSON.parse(trimmed);
        return extractRemarkString(parsed, targetMonth, depth + 1);
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  }
  if (Array.isArray(val)) {
    const matching = targetMonth
      ? val.find(
          (entry) =>
            entry &&
            typeof entry === 'object' &&
            normalizeMonthKey(
              (entry as Record<string, any>).month ?? (entry as Record<string, any>).out_month
            ) === targetMonth
        )
      : undefined;
    const ordered = matching ? [matching, ...val] : val;
    for (const entry of ordered) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry) && targetMonth) {
        const em = normalizeMonthKey(
          (entry as Record<string, any>).month ?? (entry as Record<string, any>).out_month
        );
        if (em && em !== targetMonth) continue;
      }
      const found = extractRemarkString(entry, targetMonth, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, any>;
    for (const k of [
      'remark',
      'teacher_remark',
      'monthly_remark',
      'head_remark',
      'student_remark',
      'out_remark',
      'text',
      'comment',
      'note',
      'note_text',
      'teacher_note',
      'body',
      'message',
      'description',
      'feedback',
    ]) {
      const found = extractRemarkString(obj[k], targetMonth, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function extractReportRemark(item: Record<string, any>, targetMonth?: string): string | null {
  const candidates = [
    item.remark,
    item.teacher_remark,
    item.monthly_remark,
    item.head_remark,
    item.student_remark,
    item.out_remark,
    item.out_teacher_remark,
    item.out_monthly_remark,
    item.out_head_remark,
    item.out_student_remark,
    item.teacher_remarks,
    item.monthly_remarks,
    item.student_remarks,
    item.remarks,
    item.note,
    item.note_text,
    item.teacher_note,
    item.out_note,
    item.comment,
    item.out_comment,
    item.feedback,
    item.text,
    item.body,
    item.message,
    item.description,
  ];
  for (const val of candidates) {
    const extracted = extractRemarkString(val, targetMonth);
    if (extracted) return extracted;
  }
  return null;
}

function buildTopLevelRemarksMap(
  containers: Array<Record<string, any> | null | undefined>,
  targetMonth?: string
): Map<string, string> {
  const map = new Map<string, string>();
  const recordRemark = (studentId: string, text: string | null) => {
    const sid = String(studentId || '').trim();
    if (!sid || !text || map.has(sid)) return;
    map.set(sid, text);
  };

  for (const container of containers) {
    if (!container || typeof container !== 'object') continue;
    for (const key of ['student_remarks', 'remarks', 'monthly_remarks', 'teacher_remarks']) {
      const block = container[key];
      if (!block) continue;
      if (Array.isArray(block)) {
        for (const r of block) {
          if (!r || typeof r !== 'object') continue;
          const rowMonth = normalizeMonthKey(r.month ?? r.out_month);
          if (targetMonth && rowMonth && rowMonth !== targetMonth) continue;
          const sid = String(r.student_id ?? r.out_student_id ?? r.id ?? '').trim();
          const text = extractReportRemark(r, targetMonth);
          if (sid && text) recordRemark(sid, text);
        }
      } else if (typeof block === 'object') {
        Object.entries(block as Record<string, any>).forEach(([sid, val]) => {
          const text = extractRemarkString(val, targetMonth);
          if (text) recordRemark(sid, text);
        });
      }
    }
  }
  return map;
}

function parseMonthlyReportPayload(
  data: unknown,
  fallbackMonth: string
): { month: string; children: ParentMonthlyReportChild[]; parseError?: string } {
  const topRow = extractFirstRow(data);
  if (topRow && (topRow.ok === false || topRow.success === false)) {
    const msg = extractParentRpcError(topRow, 'get_parent_monthly_report');
    return {
      month: fallbackMonth,
      children: [],
      parseError: msg
        ? msg.includes('get_parent_monthly_report')
          ? msg
          : `${msg} (get_parent_monthly_report)`
        : 'Could not load monthly report (get_parent_monthly_report).',
    };
  }

  const payloadRow =
    topRow?.report && typeof topRow.report === 'object' && !Array.isArray(topRow.report)
      ? (topRow.report as Record<string, any>)
      : topRow?.monthly_report &&
          typeof topRow.monthly_report === 'object' &&
          !Array.isArray(topRow.monthly_report)
        ? (topRow.monthly_report as Record<string, any>)
        : topRow?.data && typeof topRow.data === 'object' && !Array.isArray(topRow.data)
          ? (topRow.data as Record<string, any>)
          : topRow;

  const rawChildren = Array.isArray(payloadRow?.children)
    ? payloadRow!.children
    : Array.isArray(payloadRow?.students)
      ? payloadRow!.students
      : Array.isArray(payloadRow?.reports)
        ? payloadRow!.reports
        : Array.isArray(payloadRow?.items)
          ? payloadRow!.items
          : Array.isArray(data) && (topRow?.student_id || topRow?.out_student_id)
            ? data
            : null;

  if (!rawChildren) {
    return { month: fallbackMonth, children: [] };
  }

  const rawMonth =
    normalizeMonthKey(payloadRow?.month ?? payloadRow?.out_month ?? topRow?.month) || '';
  const targetMonthForRemarks = fallbackMonth || rawMonth;
  const topRemarksMap = buildTopLevelRemarksMap([payloadRow, topRow], targetMonthForRemarks);
  const children: ParentMonthlyReportChild[] = [];

  rawChildren.forEach((item: any) => {
    if (!item || typeof item !== 'object') return;
    const studentId = String(item.student_id ?? item.out_student_id ?? '').trim();
    if (!studentId) return;

    const presentDays = Number(item.present_days ?? item.out_present_days ?? 0);
    const absentDays = Number(item.absent_days ?? item.out_absent_days ?? 0);
    const lateDays = Number(item.late_days ?? item.out_late_days ?? 0);
    const itemMonth =
      normalizeMonthKey(item.month ?? item.out_month ?? rawMonth) || rawMonth;

    const extractedRemark =
      extractReportRemark(item, itemMonth || targetMonthForRemarks) ||
      topRemarksMap.get(studentId) ||
      null;

    children.push({
      student_id: studentId,
      student_name: String(item.student_name ?? item.out_student_name ?? 'Student').trim() || 'Student',
      class_name: String(item.class_name ?? item.out_class_name ?? '').trim(),
      month: itemMonth,
      present_days: Number.isNaN(presentDays) ? 0 : presentDays,
      absent_days: Number.isNaN(absentDays) ? 0 : absentDays,
      late_days: Number.isNaN(lateDays) ? 0 : lateDays,
      fee_status: normalizeMonthlyFeeStatus(item.fee_status ?? item.out_fee_status),
      fee_amount: item.fee_amount === '' || item.fee_amount === undefined ? null : item.fee_amount,
      remark: extractedRemark,
    });
  });

  return {
    month: rawMonth || children[0]?.month || fallbackMonth,
    children,
  };
}

function extractParentRpcError(source: unknown, rpcName?: string): string {
  if (!source) return '';
  let clean = '';
  if (typeof source === 'string') {
    const trimmed = source.trim();
    if (trimmed && trimmed !== CONNECTION_ERROR_MESSAGE) clean = trimmed;
  } else if (typeof source === 'object' && !Array.isArray(source)) {
    const obj = source as Record<string, any>;
    for (const key of ['message', 'error', 'reason', 'detail', 'details', 'hint', 'msg']) {
      const val = obj[key];
      if (typeof val === 'string' && val.trim() && val.trim() !== CONNECTION_ERROR_MESSAGE) {
        clean = val.trim();
        break;
      }
    }
  }
  if (!clean) return '';
  if (rpcName && clean.toLowerCase().includes('rpc_not_allowed')) {
    return `Server RPC blocked (rpc_not_allowed): ${rpcName} is not allowed in the Edge Function api gateway.`;
  }
  return clean;
}

/**
 * Fetch parent monthly report for all linked children:
 * Calls RPC get_parent_monthly_report({ p_parent_id, p_pin, p_month? }).
 */
export async function getParentMonthlyReport(
  parentId: string,
  pin: string,
  preferredMonth?: string,
  options?: { force?: boolean }
): Promise<ParentMonthlyReport> {
  if (!parentId || !pin) {
    return { month: '', children: [] };
  }

  const cleanMonth = normalizeMonthKey(preferredMonth);

  return fetchDeduped(
    `${parentScope(parentId)}:monthly_report:${cleanMonth || 'default'}`,
    async () => {
      try {
        let { data, error } = cleanMonth
          ? await gatewayRpc('get_parent_monthly_report', {
              p_parent_id: parentId,
              p_pin: pin,
              p_month: cleanMonth,
            })
          : await gatewayRpc('get_parent_monthly_report', {
              p_parent_id: parentId,
              p_pin: pin,
            });

        if (cleanMonth && error) {
          const errText = `${error.code || ''} ${error.message || ''}`.toLowerCase();
          if (errText.includes('date') || errText.includes('invalid input syntax')) {
            const retryDate = await gatewayRpc('get_parent_monthly_report', {
              p_parent_id: parentId,
              p_pin: pin,
              p_month: `${cleanMonth}-01`,
            });
            data = retryDate.data;
            error = retryDate.error;
          }
          if (error) {
            const retryErrText = `${error.code || ''} ${error.message || ''}`.toLowerCase();
            if (
              retryErrText.includes('pgrst202') ||
              retryErrText.includes('could not find the function') ||
              retryErrText.includes('parameter')
            ) {
              const retry = await gatewayRpc('get_parent_monthly_report', {
                p_parent_id: parentId,
                p_pin: pin,
              });
              data = retry.data;
              error = retry.error;
            }
          }
        }

        if (error) {
          console.warn('Could not load parent monthly report:', error);
          const msg = extractParentRpcError(error, 'get_parent_monthly_report');
          return {
            month: cleanMonth || '',
            children: [],
            error: isConnectionError(error)
              ? CONNECTION_ERROR_MESSAGE
              : msg
                ? msg.includes('get_parent_monthly_report')
                  ? msg
                  : `${msg} (get_parent_monthly_report)`
                : 'Could not load monthly report (get_parent_monthly_report). Please try again.',
          };
        }

        const primary = parseMonthlyReportPayload(data, cleanMonth || '');
        if (primary.parseError) {
          return {
            month: primary.month,
            children: [],
            error: primary.parseError,
          };
        }

        let mergedChildren = primary.children;
        let resolvedMonth = primary.month;

        // If any child remark is missing when p_month was supplied as YYYY-MM, try alternate p_month shapes
        const missingRemark =
          mergedChildren.length === 0 || mergedChildren.some((c) => !c.remark);
        if (cleanMonth && missingRemark) {
          const variantArgsList = [
            { p_parent_id: parentId, p_pin: pin, p_month: `${cleanMonth}-01` },
            { p_parent_id: parentId, p_pin: pin },
          ];
          const settledVariants = await Promise.allSettled(
            variantArgsList.map((args) => gatewayRpc('get_parent_monthly_report', args))
          );

          for (const settled of settledVariants) {
            if (settled.status !== 'fulfilled') continue;
            const res = settled.value;
            if (res.error || !res.data) continue;
            const alt = parseMonthlyReportPayload(res.data, cleanMonth);
            if (alt.parseError || alt.children.length === 0) continue;

            if (mergedChildren.length === 0 && (!alt.month || alt.month === cleanMonth)) {
              mergedChildren = alt.children;
              if (!resolvedMonth) resolvedMonth = alt.month;
              continue;
            }

            mergedChildren = mergedChildren.map((child) => {
              if (child.remark) return child;
              const match = alt.children.find(
                (ac) =>
                  ac.student_id === child.student_id &&
                  Boolean(ac.remark) &&
                  (!ac.month || ac.month === cleanMonth)
              );
              return match ? { ...child, remark: match.remark } : child;
            });
          }
        }

        return {
          month: resolvedMonth || mergedChildren[0]?.month || '',
          children: mergedChildren,
        };
      } catch (err: any) {
        console.warn('Error loading parent monthly report:', err);
        const msg = extractParentRpcError(err, 'get_parent_monthly_report');
        return {
          month: cleanMonth || '',
          children: [],
          error: isConnectionError(err)
            ? CONNECTION_ERROR_MESSAGE
            : msg
              ? msg.includes('get_parent_monthly_report')
                ? msg
                : `${msg} (get_parent_monthly_report)`
              : 'Could not load monthly report (get_parent_monthly_report).',
        };
      }
    },
    { ttlMs: 30_000, force: options?.force, shouldCache: (r) => !r.error }
  );
}

function normalizeLeaveStatus(raw: unknown): LeaveApplicationStatus {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'approved' || val === 'auto_approved') return 'approved';
  if (val === 'rejected') return 'rejected';
  return 'pending';
}

/**
 * Fetch parent leave applications and school leave rules:
 * Calls RPC get_my_leave_applications({ p_parent_id, p_pin }).
 */
export async function getMyLeaveApplications(
  parentId: string,
  pin: string
): Promise<ParentLeaveApplicationsResult> {
  if (!parentId || !pin) {
    return {
      ok: false,
      max_days: 0,
      approval_required: true,
      leave_receiver: null,
      applications: [],
      error: 'Please sign in again to continue.',
    };
  }

  return fetchDeduped(
    `${parentScope(parentId)}:leave_apps`,
    async () => {
      try {
    const { data, error } = await gatewayRpc('get_my_leave_applications', {
      p_parent_id: parentId,
      p_pin: pin,
    });

    if (error) {
      return {
        ok: false,
        max_days: 0,
        approval_required: true,
        leave_receiver: null,
        applications: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load leave applications. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!row || row.ok !== true) {
      return {
        ok: false,
        max_days: 0,
        approval_required: true,
        leave_receiver: null,
        applications: [],
        error: 'Could not load leave applications. Please try again.',
      };
    }

    const rawMax = Number(row.max_days ?? 0);
    const maxDays = Number.isFinite(rawMax) && rawMax > 0 ? Math.round(rawMax) : 0;
    const rawApps = Array.isArray(row.applications) ? row.applications : [];
    const applications: ParentLeaveApplication[] = [];

    rawApps.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      const id = String(item.id ?? '').trim();
      if (!id) return;
      const rawDays = Number(item.days ?? 1);
      const decidedAtRaw = item.decided_at ?? item.updated_at;
      const status =
        item.auto_approved === true ? 'approved' : normalizeLeaveStatus(item.status);
      const rawStudentId = item.student_id ? String(item.student_id).trim() : '';
      applications.push({
        id,
        student_id: rawStudentId || null,
        student_name: String(item.student_name ?? 'Student').trim() || 'Student',
        from_date: String(item.from_date ?? '').trim().slice(0, 10),
        to_date: String(item.to_date ?? '').trim().slice(0, 10),
        days: Number.isFinite(rawDays) && rawDays > 0 ? Math.round(rawDays) : 1,
        reason: String(item.reason ?? '').trim(),
        status,
        created_at: String(item.created_at ?? '').trim(),
        decided_at:
          typeof decidedAtRaw === 'string' && decidedAtRaw.trim().length > 0
            ? decidedAtRaw.trim()
            : null,
      });
    });

    return {
      ok: true,
      max_days: maxDays,
      approval_required: row.approval_required !== false,
      leave_receiver:
        typeof row.leave_receiver === 'string' && row.leave_receiver.trim().length > 0
          ? row.leave_receiver.trim()
          : null,
      applications,
    };
      } catch (err) {
        return {
          ok: false,
          max_days: 0,
          approval_required: true,
          leave_receiver: null,
          applications: [],
          error: isConnectionError(err)
            ? CONNECTION_ERROR_MESSAGE
            : 'Could not load leave applications. Please try again.',
        };
      }
    },
    { ttlMs: 30_000, shouldCache: (r) => r.ok }
  );
}

/**
 * Submit a student leave application:
 * Calls RPC apply_student_leave({ p_parent_id, p_pin, p_student_id, p_from, p_to, p_reason }).
 */
export async function applyStudentLeave(params: {
  parentId: string;
  pin: string;
  studentId: string;
  fromDate: string;
  toDate: string;
  reason: string;
}): Promise<ApplyStudentLeaveResult> {
  if (!params.parentId || !params.pin || !params.studentId) {
    return {
      ok: false,
      error: 'Please select your child and try again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('apply_student_leave', {
      p_parent_id: params.parentId,
      p_pin: params.pin,
      p_student_id: params.studentId,
      p_from: params.fromDate.trim().slice(0, 10),
      p_to: params.toDate.trim().slice(0, 10),
      p_reason: params.reason.trim(),
    });

    if (error) {
      return {
        ok: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not send your application. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!row) {
      return {
        ok: false,
        error: 'Could not send your application. Please try again.',
      };
    }

    if (row.ok === true) {
      const rawDays = Number(row.days ?? 1);
      invalidateCachePrefix(`${parentScope(params.parentId)}:leave_apps`);
      return {
        ok: true,
        application_id: row.application_id ? String(row.application_id) : undefined,
        status: normalizeLeaveStatus(row.status),
        days: Number.isFinite(rawDays) && rawDays > 0 ? Math.round(rawDays) : 1,
      };
    }

    const errorCode = String(row.error ?? row.reason ?? '').trim().toLowerCase();
    const rawMax = Number(row.max_days ?? 0);
    const maxDays = Number.isFinite(rawMax) && rawMax > 0 ? Math.round(rawMax) : undefined;

    if (errorCode === 'too_many_days') {
      return {
        ok: false,
        errorCode,
        max_days: maxDays,
        error: maxDays
          ? `Maximum ${maxDays} days allowed.`
          : 'Too many days selected. Please shorten the leave period.',
      };
    }
    if (errorCode === 'bad_dates') {
      return {
        ok: false,
        errorCode,
        error: 'Please check the From and To dates.',
      };
    }
    if (errorCode === 'already_applied') {
      return {
        ok: false,
        errorCode,
        error: 'You already applied for leave on these dates.',
      };
    }
    if (errorCode === 'not_your_child') {
      return {
        ok: false,
        errorCode,
        error: 'Please select your child and try again.',
      };
    }

    return {
      ok: false,
      errorCode,
      error: 'Could not send your application. Please try again.',
    };
  } catch (err) {
    return {
      ok: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not send your application. Please try again.',
    };
  }
}




