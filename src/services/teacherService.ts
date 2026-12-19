import { gatewayRpc, isConnectionError, CONNECTION_ERROR_MESSAGE } from '../lib/supabase';
import {
  AnnouncementItem,
  ClassLeaveApplication,
  ClassLeaveApplicationsResult,
  ClassRemarkStudent,
  ClassRemarksResult,
  LeaveApplicationStatus,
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
  const cleanMonth = String(month || '').trim().slice(0, 7);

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
      return {
        ok: false,
        is_head: false,
        class_name: '',
        month: cleanMonth,
        students: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load student reports. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (!row || row.ok !== true) {
      return {
        ok: false,
        is_head: false,
        class_name: '',
        month: cleanMonth,
        students: [],
        error: 'Could not load student reports. Please try again.',
      };
    }

    const isHead = row.is_head === true;
    const rawStudents = Array.isArray(row.students) ? row.students : [];
    const students: ClassRemarkStudent[] = [];

    rawStudents.forEach((item: any) => {
      if (!item || typeof item !== 'object') return;
      const studentId = String(item.student_id ?? '').trim();
      if (!studentId) return;

      const rollRaw = item.roll_no;
      const rollNo =
        rollRaw === null || rollRaw === undefined || String(rollRaw).trim() === ''
          ? null
          : String(rollRaw).trim();

      const remarkText =
        typeof item.remark === 'string' && item.remark.trim().length > 0
          ? item.remark.trim()
          : null;

      students.push({
        student_id: studentId,
        student_name: String(item.student_name ?? 'Student').trim() || 'Student',
        roll_no: rollNo,
        remark: remarkText,
      });
    });

    return {
      ok: true,
      is_head: isHead,
      class_name: String(row.class_name ?? '').trim(),
      month: String(row.month ?? cleanMonth).trim().slice(0, 7) || cleanMonth,
      students,
    };
  } catch (err) {
    console.warn('Error loading class remarks:', err);
    return {
      ok: false,
      is_head: false,
      class_name: '',
      month: cleanMonth,
      students: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load student reports. Please try again.',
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
  const cleanMonth = String(month || '').trim().slice(0, 7);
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
      return {
        ok: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not save. Please try again.',
      };
    }

    const row = extractFirstRow(data);
    if (row && row.ok === true) {
      return { ok: true };
    }

    return {
      ok: false,
      error: 'Could not save. Please try again.',
    };
  } catch (err) {
    console.warn('Error saving student remark:', err);
    return {
      ok: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not save. Please try again.',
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

