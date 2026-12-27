import { gatewayRpc, isConnectionError, CONNECTION_ERROR_MESSAGE } from '../lib/supabase';
import { normalizeMonthKey } from '../utils/dateUtils';
import {
  AnnouncementItem,
  ClassLeaveApplication,
  ClassLeaveApplicationsResult,
  ClassRemarkStudent,
  ClassRemarksResult,
  IncomingTransferRequest,
  LeaveApplicationStatus,
  MyTransferRequestsResult,
  OutgoingTransferRequest,
  RequestPeriodTransferResult,
  TransferPeriodItem,
  TransferPeriodsResult,
  TransferRequestStatus,
  TransferTeacherOption,
  TransferTeachersResult,
} from '../types';

function extractFirstRow(data: unknown): Record<string, any> | null {
  if (Array.isArray(data)) {
    return data.length > 0 && data[0] && typeof data[0] === 'object' ? (data[0] as Record<string, any>) : null;
  }
  if (data && typeof data === 'object') {
    return data as Record<string, any>;
  }
  return null;
}

function extractTeacherRpcError(source: unknown, rpcName?: string): string {
  if (!source) return '';
  let raw = '';
  if (typeof source === 'string') {
    raw = source.trim();
  } else if (typeof source === 'object' && !Array.isArray(source)) {
    const obj = source as Record<string, any>;
    for (const key of ['message', 'error', 'reason', 'detail', 'details', 'hint', 'msg', 'code']) {
      const val = obj[key];
      if (typeof val === 'string' && val.trim() && val.trim() !== CONNECTION_ERROR_MESSAGE) {
        raw = val.trim();
        break;
      }
    }
  }
  if (!raw || raw === CONNECTION_ERROR_MESSAGE) return '';
  const lower = raw.toLowerCase();
  if (
    lower.includes('rpc_not_allowed') ||
    lower.includes('unknown_rpc') ||
    lower.includes('permission denied')
  ) {
    const target = rpcName ? `${rpcName}: ` : '';
    return `Server RPC blocked (${target}${raw}). Update the Edge gateway allowlist / RPC permissions.`;
  }
  return raw;
}

function isRowInactiveOrDeleted(item: Record<string, any>): boolean {
  if (
    item.is_active === false ||
    item.is_active === 'false' ||
    item.is_active === 0 ||
    item.active === false ||
    item.active === 'false' ||
    item.active === 0 ||
    item.is_deleted === true ||
    item.deleted === true ||
    (item.deleted_at !== null && item.deleted_at !== undefined && String(item.deleted_at).trim() !== '')
  ) {
    return true;
  }
  const st = String(item.status ?? '').trim().toLowerCase();
  return st === 'inactive' || st === 'deleted' || st === 'deactivated' || st === 'archived';
}

function mapAnnouncementRows(data: unknown): AnnouncementItem[] {
  const rows = Array.isArray(data) ? data : [];
  const items: AnnouncementItem[] = [];

  rows.forEach((row: any) => {
    if (!row || typeof row !== 'object') return;
    const id = String(row.out_id ?? row.id ?? '').trim();
    const title = String(row.out_title ?? row.title ?? '').trim();
    const body = String(row.out_body ?? row.body ?? '').trim();
    const createdAt = String(row.out_created_at ?? row.created_at ?? '').trim();

    if (!title && !body) return;

    items.push({
      id: id || `${createdAt}-${title}`,
      title,
      body,
      created_at: createdAt,
    });
  });

  items.sort((a, b) => {
    const timeA = Date.parse(a.created_at);
    const timeB = Date.parse(b.created_at);
    if (!Number.isNaN(timeA) && !Number.isNaN(timeB)) {
      return timeB - timeA;
    }
    return b.created_at.localeCompare(a.created_at);
  });

  return items;
}

/**
 * Fetch teacher announcements:
 * Calls RPC get_my_announcements({ p_teacher_id, p_pin, p_limit: 30 }).
 */
export async function getMyAnnouncements(
  teacherId: string,
  pin: string,
  limit: number = 30
): Promise<{ announcements: AnnouncementItem[] }> {
  if (!teacherId || !pin) {
    return { announcements: [] };
  }

  try {
    const { data, error } = await gatewayRpc('get_my_announcements', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_limit: limit,
    });

    if (error) {
      console.warn('Could not load teacher announcements:', error);
      return { announcements: [] };
    }

    return { announcements: mapAnnouncementRows(data) };
  } catch (err) {
    console.warn('Error loading teacher announcements:', err);
    return { announcements: [] };
  }
}

/**
 * Fetch monthly student remarks for the head teacher's class:
 * Calls RPC get_my_class_remarks({ p_teacher_id, p_pin, p_month }).
 */
export async function getMyClassRemarks(
  teacherId: string,
  pin: string,
  month: string
): Promise<ClassRemarksResult> {
  const cleanMonth = normalizeMonthKey(month) || String(month || '').trim().slice(0, 7);

  if (!teacherId || !pin || !cleanMonth) {
    return {
      ok: false,
      is_head: false,
      class_name: '',
      month: cleanMonth,
      students: [],
      error: 'Your session has expired. Please sign in again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('get_my_class_remarks', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_month: cleanMonth,
    });

    if (error) {
      console.warn('Could not load class remarks:', error);
      const msg = extractTeacherRpcError(error, 'get_my_class_remarks');
      return {
        ok: false,
        is_head: false,
        class_name: '',
        month: cleanMonth,
        students: [],
        error: isConnectionError(error)
          ? `${CONNECTION_ERROR_MESSAGE} (get_my_class_remarks)`
          : msg
            ? `${msg} (get_my_class_remarks)`
            : 'Could not load student reports (get_my_class_remarks). Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!row || (row.ok !== true && row.success !== true)) {
      const msg = extractTeacherRpcError(row, 'get_my_class_remarks');
      return {
        ok: false,
        is_head: false,
        class_name: '',
        month: cleanMonth,
        students: [],
        error: msg
          ? `${msg} (get_my_class_remarks)`
          : 'Could not load student reports (get_my_class_remarks). Please try again.',
      };
    }

    const isHead = row.is_head === true;
    const rawStudents = Array.isArray(row.students)
      ? row.students
      : Array.isArray(row.items)
        ? row.items
        : Array.isArray(data) && (data[0]?.student_id || data[0]?.out_student_id)
          ? data
          : [];
    const students: ClassRemarkStudent[] = [];

    rawStudents.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      const studentId = String(item.student_id ?? item.out_student_id ?? '').trim();
      if (!studentId) return;

      const rollRaw = item.roll_no ?? item.out_roll_no;
      const rollNo =
        rollRaw === null || rollRaw === undefined || String(rollRaw).trim() === ''
          ? null
          : String(rollRaw).trim();

      const remarkCandidates = [
        item.remark,
        item.teacher_remark,
        item.monthly_remark,
        item.head_remark,
        item.student_remark,
        item.out_remark,
        item.out_teacher_remark,
        item.out_monthly_remark,
        item.out_head_remark,
        item.comment,
        item.note,
      ];
      let remarkText: string | null = null;
      for (const cand of remarkCandidates) {
        if (typeof cand === 'string' && cand.trim().length > 0) {
          remarkText = cand.trim();
          break;
        }
      }

      students.push({
        student_id: studentId,
        student_name: String(item.student_name ?? item.out_student_name ?? 'Student').trim() || 'Student',
        roll_no: rollNo,
        remark: remarkText,
      });
    });

    const returnedMonth = normalizeMonthKey(row.month) || String(row.month ?? cleanMonth).trim().slice(0, 7) || cleanMonth;
    return {
      ok: true,
      is_head: isHead,
      class_name: String(row.class_name ?? '').trim(),
      month: returnedMonth,
      students,
    };
  } catch (err) {
    console.warn('Error loading class remarks:', err);
    const msg = extractTeacherRpcError(err, 'get_my_class_remarks');
    return {
      ok: false,
      is_head: false,
      class_name: '',
      month: cleanMonth,
      students: [],
      error: isConnectionError(err)
        ? `${CONNECTION_ERROR_MESSAGE} (get_my_class_remarks)`
        : msg
          ? `${msg} (get_my_class_remarks)`
          : 'Could not load student reports (get_my_class_remarks). Please try again.',
    };
  }
}

/**
 * Save (or clear when empty) a monthly student remark:
 * Calls RPC save_student_remark({ p_teacher_id, p_pin, p_student_id, p_month, p_remark }).
 */
export async function saveStudentRemark(
  teacherId: string,
  pin: string,
  studentId: string,
  month: string,
  remark: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanMonth = normalizeMonthKey(month) || String(month || '').trim().slice(0, 7);
  const cleanRemark = String(remark ?? '').trim();

  if (!teacherId || !pin || !studentId || !cleanMonth) {
    return {
      ok: false,
      error: 'Could not save. Please try again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('save_student_remark', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_student_id: studentId,
      p_month: cleanMonth,
      p_remark: cleanRemark,
    });

    if (error) {
      console.warn('Could not save student remark:', error);
      const serverMsg = extractTeacherRpcError(error, 'save_student_remark');
      return {
        ok: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : serverMsg || 'Could not save remark (save_student_remark). Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && (row.ok === true || row.success === true)) {
      return { ok: true };
    }

    const rowErr = extractTeacherRpcError(row, 'save_student_remark');
    return {
      ok: false,
      error: rowErr || 'Could not save remark (save_student_remark). Please try again.',
    };
  } catch (err) {
    console.warn('Error saving student remark:', err);
    const msg = extractTeacherRpcError(err, 'save_student_remark');
    return {
      ok: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : msg || 'Could not save remark (save_student_remark). Please try again.',
    };
  }
}

function normalizeLeaveStatus(raw: unknown): LeaveApplicationStatus {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'approved' || val === 'auto_approved') return 'approved';
  if (val === 'rejected') return 'rejected';
  return 'pending';
}

/**
 * Fetch student leave applications for the head teacher's class:
 * Calls RPC get_class_leave_applications({ p_teacher_id, p_pin }).
 */
export async function getClassLeaveApplications(
  teacherId: string,
  pin: string
): Promise<ClassLeaveApplicationsResult> {
  if (!teacherId || !pin) {
    return {
      ok: false,
      is_head: false,
      applications: [],
      error: 'Your session has expired. Please sign in again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('get_class_leave_applications', {
      p_teacher_id: teacherId,
      p_pin: pin,
    });

    if (error) {
      return {
        ok: false,
        is_head: false,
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
        is_head: false,
        applications: [],
        error: 'Could not load leave applications. Please try again.',
      };
    }

    const isHead = row.is_head === true;
    const rawApps = Array.isArray(row.applications) ? row.applications : [];
    const applications: ClassLeaveApplication[] = [];

    rawApps.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      const id = String(item.id ?? '').trim();
      if (!id) return;
      const rawDays = Number(item.days ?? 1);
      applications.push({
        id,
        student_name: String(item.student_name ?? 'Student').trim() || 'Student',
        class_name: String(item.class_name ?? '').trim(),
        from_date: String(item.from_date ?? '').trim().slice(0, 10),
        to_date: String(item.to_date ?? '').trim().slice(0, 10),
        days: Number.isFinite(rawDays) && rawDays > 0 ? Math.round(rawDays) : 1,
        reason: String(item.reason ?? '').trim(),
        status: normalizeLeaveStatus(item.status),
        created_at:
          typeof item.created_at === 'string' && item.created_at.trim().length > 0
            ? item.created_at.trim()
            : null,
      });
    });

    return {
      ok: true,
      is_head: isHead,
      applications,
    };
  } catch (err) {
    return {
      ok: false,
      is_head: false,
      applications: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load leave applications. Please try again.',
    };
  }
}

/**
 * Approve or reject a student leave application:
 * Calls RPC decide_leave_application({ p_teacher_id, p_pin, p_application_id, p_approve }).
 */
export async function decideLeaveApplication(
  teacherId: string,
  pin: string,
  applicationId: string,
  approve: boolean
): Promise<{ ok: boolean; status?: LeaveApplicationStatus; error?: string }> {
  if (!teacherId || !pin || !applicationId) {
    return {
      ok: false,
      error: 'Could not save. Please try again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('decide_leave_application', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_application_id: applicationId,
      p_approve: approve,
    });

    if (error) {
      return {
        ok: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not save your decision. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && row.ok === true) {
      return {
        ok: true,
        status: normalizeLeaveStatus(row.status ?? (approve ? 'approved' : 'rejected')),
      };
    }

    return {
      ok: false,
      error: 'Could not save your decision. Please try again.',
    };
  } catch (err) {
    return {
      ok: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not save your decision. Please try again.',
    };
  }
}

function normalizeTransferStatus(raw: unknown): TransferRequestStatus {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'accepted' || val === 'approved') return 'accepted';
  if (val === 'declined' || val === 'rejected') return 'declined';
  if (val === 'cancelled' || val === 'canceled') return 'cancelled';
  return 'pending';
}

/**
 * Fetch the teacher's own periods available for transfer:
 * Calls RPC get_my_periods_for_transfer({ p_teacher_id, p_pin }).
 */
export async function getMyPeriodsForTransfer(
  teacherId: string,
  pin: string
): Promise<TransferPeriodsResult> {
  if (!teacherId || !pin) {
    return {
      ok: false,
      periods: [],
      error: 'Your session has expired. Please sign in again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('get_my_periods_for_transfer', {
      p_teacher_id: teacherId,
      p_pin: pin,
    });

    if (error) {
      const msg = extractTeacherRpcError(error, 'get_my_periods_for_transfer');
      return {
        ok: false,
        periods: [],
        error: isConnectionError(error)
          ? `${CONNECTION_ERROR_MESSAGE} (get_my_periods_for_transfer)`
          : msg
            ? `${msg} (get_my_periods_for_transfer)`
            : 'Could not load your periods (get_my_periods_for_transfer). Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!row || (row.ok !== true && row.success !== true)) {
      const msg = extractTeacherRpcError(row, 'get_my_periods_for_transfer');
      return {
        ok: false,
        periods: [],
        error: msg
          ? `${msg} (get_my_periods_for_transfer)`
          : 'Could not load your periods (get_my_periods_for_transfer). Please try again.',
      };
    }

    const rawPeriods = Array.isArray(row.periods) ? row.periods : [];
    const seenPeriodKeys = new Set<string>();
    const periods: TransferPeriodItem[] = [];

    rawPeriods.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      if (isRowInactiveOrDeleted(item)) return;
      const st = String(item.status ?? item.cover_status ?? '').trim().toLowerCase();
      if (st === 'cancelled' || st === 'canceled' || st === 'deleted' || st === 'inactive') return;

      const id = String(item.daily_timetable_id ?? item.id ?? '').trim();
      if (!id) return;
      const dateStr = String(item.date ?? '').trim().slice(0, 10);
      const className = String(item.class_name ?? '').trim();
      const subjectName = String(item.subject_name ?? '').trim();
      const rawPeriodNo = Number(item.period_no ?? item.period_number ?? 0);
      const periodNo = Number.isFinite(rawPeriodNo) && rawPeriodNo > 0 ? Math.round(rawPeriodNo) : 0;
      const dedupeKey = `${id}|${dateStr}|${periodNo}`;
      if (seenPeriodKeys.has(dedupeKey)) return;
      seenPeriodKeys.add(dedupeKey);

      periods.push({
        daily_timetable_id: id,
        date: dateStr,
        class_name: className,
        period_no: periodNo,
        subject_name: subjectName,
      });
    });

    return { ok: true, periods };
  } catch (err) {
    const msg = extractTeacherRpcError(err);
    return {
      ok: false,
      periods: [],
      error: isConnectionError(err)
        ? `${CONNECTION_ERROR_MESSAGE} (get_my_periods_for_transfer)`
        : msg
          ? `${msg} (get_my_periods_for_transfer)`
          : 'Could not load your periods (get_my_periods_for_transfer). Please try again.',
    };
  }
}

/**
 * Fetch colleague teachers eligible to receive a period transfer:
 * Calls RPC get_teachers_for_transfer({ p_teacher_id, p_pin }).
 */
export async function getTeachersForTransfer(
  teacherId: string,
  pin: string
): Promise<TransferTeachersResult> {
  if (!teacherId || !pin) {
    return {
      ok: false,
      teachers: [],
      error: 'Your session has expired. Please sign in again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('get_teachers_for_transfer', {
      p_teacher_id: teacherId,
      p_pin: pin,
    });

    if (error) {
      const msg = extractTeacherRpcError(error, 'get_teachers_for_transfer');
      return {
        ok: false,
        teachers: [],
        error: isConnectionError(error)
          ? `${CONNECTION_ERROR_MESSAGE} (get_teachers_for_transfer)`
          : msg
            ? `${msg} (get_teachers_for_transfer)`
            : 'Could not load teachers (get_teachers_for_transfer). Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!row || (row.ok !== true && row.success !== true)) {
      const msg = extractTeacherRpcError(row, 'get_teachers_for_transfer');
      return {
        ok: false,
        teachers: [],
        error: msg
          ? `${msg} (get_teachers_for_transfer)`
          : 'Could not load teachers (get_teachers_for_transfer). Please try again.',
      };
    }

    const rawTeachers = Array.isArray(row.teachers) ? row.teachers : [];
    const seenIds = new Set<string>();
    const teachers: TransferTeacherOption[] = [];

    rawTeachers.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      if (isRowInactiveOrDeleted(item)) return;
      const id = String(item.id ?? item.teacher_id ?? '').trim();
      const name = String(item.name ?? item.teacher_name ?? '').trim();
      if (!id || !name || seenIds.has(id)) return;
      seenIds.add(id);
      teachers.push({ id, name });
    });

    return { ok: true, teachers };
  } catch (err) {
    const msg = extractTeacherRpcError(err);
    return {
      ok: false,
      teachers: [],
      error: isConnectionError(err)
        ? `${CONNECTION_ERROR_MESSAGE} (get_teachers_for_transfer)`
        : msg
          ? `${msg} (get_teachers_for_transfer)`
          : 'Could not load teachers (get_teachers_for_transfer). Please try again.',
    };
  }
}

/**
 * Request a transfer of a scheduled period to another teacher:
 * Calls RPC request_period_transfer({ p_teacher_id, p_pin, p_daily_timetable_id, p_to_teacher_id }).
 */
export async function requestPeriodTransfer(
  teacherId: string,
  pin: string,
  dailyTimetableId: string,
  toTeacherId: string
): Promise<RequestPeriodTransferResult> {
  if (!teacherId || !pin || !dailyTimetableId || !toTeacherId) {
    return {
      ok: false,
      error: 'Please select a teacher and try again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('request_period_transfer', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_daily_timetable_id: dailyTimetableId,
      p_to_teacher_id: toTeacherId,
    });

    if (error) {
      const msg = extractTeacherRpcError(error, 'request_period_transfer');
      return {
        ok: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : msg || 'Could not send your transfer request. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!row) {
      return {
        ok: false,
        error: 'Could not send your transfer request. Please try again.',
      };
    }

    if (row.ok === true || row.success === true) {
      return {
        ok: true,
        request_id: row.request_id ? String(row.request_id) : undefined,
      };
    }

    const errorCode = String(row.error ?? row.reason ?? '').trim().toLowerCase();
    if (errorCode === 'receiver_busy') {
      return {
        ok: false,
        errorCode,
        error: 'That teacher already has a period at this time.',
      };
    }
    if (errorCode === 'already_pending') {
      return {
        ok: false,
        errorCode,
        error: 'A transfer request for this period is already pending.',
      };
    }

    const serverMsg = extractTeacherRpcError(row, 'request_period_transfer');
    return {
      ok: false,
      errorCode,
      error: serverMsg || 'Could not send your transfer request. Please try again.',
    };
  } catch (err) {
    const msg = extractTeacherRpcError(err, 'request_period_transfer');
    return {
      ok: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : msg || 'Could not send your transfer request. Please try again.',
    };
  }
}

/**
 * Fetch incoming and outgoing period transfer requests for this teacher:
 * Calls RPC get_my_transfer_requests({ p_teacher_id, p_pin }).
 */
export async function getMyTransferRequests(
  teacherId: string,
  pin: string
): Promise<MyTransferRequestsResult> {
  if (!teacherId || !pin) {
    return {
      ok: false,
      incoming: [],
      outgoing: [],
      error: 'Your session has expired. Please sign in again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('get_my_transfer_requests', {
      p_teacher_id: teacherId,
      p_pin: pin,
    });

    if (error) {
      const msg = extractTeacherRpcError(error, 'get_my_transfer_requests');
      return {
        ok: false,
        incoming: [],
        outgoing: [],
        error: isConnectionError(error)
          ? `${CONNECTION_ERROR_MESSAGE} (get_my_transfer_requests)`
          : msg
            ? `${msg} (get_my_transfer_requests)`
            : 'Could not load transfer requests (get_my_transfer_requests). Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!row || (row.ok !== true && row.success !== true)) {
      const msg = extractTeacherRpcError(row, 'get_my_transfer_requests');
      return {
        ok: false,
        incoming: [],
        outgoing: [],
        error: msg
          ? `${msg} (get_my_transfer_requests)`
          : 'Could not load transfer requests (get_my_transfer_requests). Please try again.',
      };
    }

    const rawIncoming = Array.isArray(row.incoming) ? row.incoming : [];
    const incoming: IncomingTransferRequest[] = [];
    rawIncoming.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      const id = String(item.id ?? '').trim();
      if (!id) return;
      const rawPeriodNo = Number(item.period_no ?? 0);
      incoming.push({
        id,
        from_name: String(item.from_name ?? 'Teacher').trim() || 'Teacher',
        class_name: String(item.class_name ?? '').trim(),
        subject_name: String(item.subject_name ?? '').trim(),
        date: String(item.date ?? '').trim().slice(0, 10),
        period_no: Number.isFinite(rawPeriodNo) && rawPeriodNo > 0 ? Math.round(rawPeriodNo) : 0,
        status: normalizeTransferStatus(item.status),
        created_at:
          typeof item.created_at === 'string' && item.created_at.trim().length > 0
            ? item.created_at.trim()
            : null,
      });
    });

    const rawOutgoing = Array.isArray(row.outgoing) ? row.outgoing : [];
    const outgoing: OutgoingTransferRequest[] = [];
    rawOutgoing.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      const id = String(item.id ?? '').trim();
      if (!id) return;
      const rawPeriodNo = Number(item.period_no ?? 0);
      const decidedAtRaw = item.decided_at ?? item.updated_at;
      outgoing.push({
        id,
        to_name: String(item.to_name ?? 'Teacher').trim() || 'Teacher',
        class_name: String(item.class_name ?? '').trim(),
        subject_name: String(item.subject_name ?? '').trim(),
        date: String(item.date ?? '').trim().slice(0, 10),
        period_no: Number.isFinite(rawPeriodNo) && rawPeriodNo > 0 ? Math.round(rawPeriodNo) : 0,
        status: normalizeTransferStatus(item.status),
        created_at:
          typeof item.created_at === 'string' && item.created_at.trim().length > 0
            ? item.created_at.trim()
            : null,
        decided_at:
          typeof decidedAtRaw === 'string' && decidedAtRaw.trim().length > 0
            ? decidedAtRaw.trim()
            : null,
      });
    });

    return { ok: true, incoming, outgoing };
  } catch (err) {
    const msg = extractTeacherRpcError(err);
    return {
      ok: false,
      incoming: [],
      outgoing: [],
      error: isConnectionError(err)
        ? `${CONNECTION_ERROR_MESSAGE} (get_my_transfer_requests)`
        : msg
          ? `${msg} (get_my_transfer_requests)`
          : 'Could not load transfer requests (get_my_transfer_requests). Please try again.',
    };
  }
}

/**
 * Accept or decline an incoming period transfer request:
 * Calls RPC decide_period_transfer({ p_teacher_id, p_pin, p_request_id, p_accept }).
 */
export async function decidePeriodTransfer(
  teacherId: string,
  pin: string,
  requestId: string,
  accept: boolean
): Promise<{ ok: boolean; error?: string }> {
  if (!teacherId || !pin || !requestId) {
    return {
      ok: false,
      error: 'Could not save your decision. Please try again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('decide_period_transfer', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_request_id: requestId,
      p_accept: accept,
    });

    if (error) {
      const msg = extractTeacherRpcError(error, 'decide_period_transfer');
      return {
        ok: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : msg || 'Could not save your decision (decide_period_transfer). Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && (row.ok === true || row.success === true)) {
      return { ok: true };
    }

    const serverMsg = extractTeacherRpcError(row, 'decide_period_transfer');
    return {
      ok: false,
      error: serverMsg || 'Could not save your decision (decide_period_transfer). Please try again.',
    };
  } catch (err) {
    const msg = extractTeacherRpcError(err, 'decide_period_transfer');
    return {
      ok: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : msg || 'Could not save your decision (decide_period_transfer). Please try again.',
    };
  }
}

/**
 * Cancel an outgoing pending period transfer request:
 * Calls RPC cancel_period_transfer({ p_teacher_id, p_pin, p_request_id }).
 */
export async function cancelPeriodTransfer(
  teacherId: string,
  pin: string,
  requestId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!teacherId || !pin || !requestId) {
    return {
      ok: false,
      error: 'Could not cancel request. Please try again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('cancel_period_transfer', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_request_id: requestId,
    });

    if (error) {
      const msg = extractTeacherRpcError(error, 'cancel_period_transfer');
      return {
        ok: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : msg || 'Could not cancel request (cancel_period_transfer). Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && (row.ok === true || row.success === true)) {
      return { ok: true };
    }

    const serverMsg = extractTeacherRpcError(row, 'cancel_period_transfer');
    return {
      ok: false,
      error: serverMsg || 'Could not cancel request (cancel_period_transfer). Please try again.',
    };
  } catch (err) {
    const msg = extractTeacherRpcError(err, 'cancel_period_transfer');
    return {
      ok: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : msg || 'Could not cancel request (cancel_period_transfer). Please try again.',
    };
  }
}


