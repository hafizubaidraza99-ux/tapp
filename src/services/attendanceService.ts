import { gatewayRpc, isConnectionError, CONNECTION_ERROR_MESSAGE } from '../lib/supabase';
import {
  AttendanceRecord,
  AttendanceStatus,
  ClassStudentGroup,
  ClassStudentRow,
  StudentAttendanceStatus,
} from '../types';
import { getTodayDateString } from '../utils/dateUtils';
import { getStoredSession } from './authService';

function mapRecord(row: any): AttendanceRecord {
  return {
    id: row.out_id,
    school_id: row.out_school_id,
    teacher_id: row.out_teacher_id,
    date: row.out_date,
    status: row.out_status,
    source: row.out_source,
    reply_at: row.out_reply_at,
    created_at: row.out_reply_at || row.out_updated_at,
    updated_at: row.out_updated_at,
  };
}

/**
 * Fetch today's attendance record for the logged-in teacher using secure RPC get_my_attendance
 */
export async function getTodayAttendance(params: {
  schoolId: string;
  teacherId: string;
  timezone: string;
}): Promise<{
  record: AttendanceRecord | null;
  todayDate: string;
  error?: string;
}> {
  const todayDate = getTodayDateString(params.timezone);
  const session = getStoredSession();
  const pin = session?.pin || '';
  try {
    const { data, error } = await gatewayRpc('get_my_attendance', {
      p_teacher_id: params.teacherId,
      p_pin: pin,
      p_limit: 60,
    });

    if (error) {
      console.warn('Could not fetch today attendance:', error);
      return {
        record: null,
        todayDate,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : "Could not load today's attendance. Please try again.",
      };
    }

    const rows = (data as any[]) || [];
    const matched = rows.find((r) => r.out_date === todayDate);

    return {
      record: matched ? mapRecord(matched) : null,
      todayDate,
    };
  } catch (err: any) {
    return {
      record: null,
      todayDate,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : "Could not load today's attendance. Please try again.",
    };
  }
}

/**
 * Submit attendance for today:
 * Calls Supabase RPC: submit_today_attendance(p_phone, p_pin, p_status)
 */
export async function submitTodayAttendance(params: {
  schoolId: string;
  teacherId: string;
  timezone: string;
  cutoffTime: string;
  status: 'present' | 'absent' | 'late';
  phone?: string;
  pin?: string;
}): Promise<{
  success: boolean;
  record?: AttendanceRecord;
  error?: string;
  locked?: boolean;
}> {
  const session = getStoredSession();
  const phone = params.phone || session?.whatsappNumber;
  const pin = params.pin || session?.pin;

  if (!phone || !pin) {
    return {
      success: false,
      error: 'Please sign in again to submit attendance.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('submit_today_attendance', {
      p_phone: phone,
      p_pin: pin,
      p_status: params.status,
    });

    if (error) {
      console.warn('Could not submit attendance:', error);
      return {
        success: false,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not save your attendance. Please try again.',
      };
    }

    if (!data || !Array.isArray(data) || data.length === 0) {
      return {
        success: false,
        error: 'Please check code / phone / PIN.',
      };
    }

    const resRow = data[0] as {
      out_success: boolean;
      out_reason: string;
      out_teacher_id: string;
      out_school_id: string;
      out_saved_date: string;
      out_saved_status: string;
    };

    if (!resRow.out_success) {
      const reason = resRow.out_reason;
      if (reason === 'invalid_credentials') {
        return { success: false, error: 'Please check code / phone / PIN.' };
      }
      if (reason === 'after_cutoff') {
        return {
          success: false,
          locked: true,
          error: `Attendance submission locked. Cutoff was passed.`,
        };
      }
      if (reason === 'vacation') {
        return {
          success: false,
          locked: true,
          error: 'School is on vacation. Attendance is off.',
        };
      }
      if (reason === 'locked') {
        return {
          success: false,
          locked: true,
          error: 'Account is locked due to incorrect PIN attempts.',
        };
      }
      if (reason === 'invalid_status') {
        return { success: false, error: 'Invalid attendance status.' };
      }
      return { success: false, error: reason || 'Could not save attendance.' };
    }

    const attendanceRecord: AttendanceRecord = {
      id: `${resRow.out_saved_date}-${resRow.out_teacher_id}`,
      school_id: resRow.out_school_id,
      teacher_id: resRow.out_teacher_id,
      date: resRow.out_saved_date,
      status: (resRow.out_saved_status as AttendanceStatus) || params.status,
      source: 'app',
      updated_at: new Date().toISOString(),
    };

    return {
      success: true,
      record: attendanceRecord,
    };
  } catch (err: any) {
    console.warn('Error submitting attendance:', err);
    return {
      success: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not save your attendance. Please try again.',
    };
  }
}

/**
 * Fetch past attendance days for that teacher using secure RPC get_my_attendance
 */
export async function getTeacherAttendanceHistory(params: {
  schoolId: string;
  teacherId: string;
  limit?: number;
}): Promise<{
  records: AttendanceRecord[];
  error?: string;
}> {
  const session = getStoredSession();
  const pin = session?.pin || '';
  try {
    const { data, error } = await gatewayRpc('get_my_attendance', {
      p_teacher_id: params.teacherId,
      p_pin: pin,
      p_limit: params.limit || 60,
    });

    if (error) {
      console.warn('Could not fetch attendance history:', error);
      return {
        records: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load your history. Please try again.',
      };
    }

    const rows = (data as any[]) || [];
    const records = rows.map(mapRecord);

    return { records };
  } catch (err: any) {
    return {
      records: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load your history. Please try again.',
    };
  }
}

function extractScalarText(data: unknown): string {
  if (typeof data === 'string') {
    return data.trim().toLowerCase();
  }
  if (Array.isArray(data) && data.length > 0) {
    const first = data[0];
    if (typeof first === 'string') {
      return first.trim().toLowerCase();
    }
    if (first && typeof first === 'object') {
      const vals = Object.values(first);
      if (vals.length > 0 && typeof vals[0] === 'string') {
        return vals[0].trim().toLowerCase();
      }
    }
  }
  return '';
}

export function formatTime12Hour(timeStr: string | null | undefined): string | null {
  if (!timeStr) return null;
  const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hours24 = parseInt(match[1], 10);
  const minutes = match[2];
  if (Number.isNaN(hours24) || hours24 < 0 || hours24 > 23) return null;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${minutes} ${period}`;
}

export function buildMarkingWindowMessage(
  windowStart: string | null | undefined,
  windowEnd: string | null | undefined
): string {
  const startFormatted = formatTime12Hour(windowStart);
  const endFormatted = formatTime12Hour(windowEnd);
  if (startFormatted && endFormatted) {
    return `Student attendance can only be marked between ${startFormatted} and ${endFormatted}.`;
  }
  return 'Student attendance can only be marked in the set time.';
}

/**
 * Fetch today's students for every class where the signed-in teacher is the head teacher
 * or covering an absent head teacher's period today
 * using secure RPC get_my_class_students(p_teacher_id, p_pin, p_date)
 */
export async function getClassStudents(params: {
  teacherId: string;
  timezone: string;
  pin?: string;
}): Promise<{
  groups: ClassStudentGroup[];
  todayDate: string;
  markingOpen: boolean;
  windowStart: string | null;
  windowEnd: string | null;
  error?: string;
}> {
  const todayDate = getTodayDateString(params.timezone);
  const session = getStoredSession();
  const pin = params.pin || session?.pin || '';

  if (!params.teacherId || !pin) {
    return {
      groups: [],
      todayDate,
      markingOpen: true,
      windowStart: null,
      windowEnd: null,
      error: 'Your session has expired. Please sign in again.',
    };
  }

  try {
    const { data, error } = await gatewayRpc('get_my_class_students', {
      p_teacher_id: params.teacherId,
      p_pin: pin,
      p_date: todayDate,
    });

    if (error) {
      if (isConnectionError(error)) {
        return {
          groups: [],
          todayDate,
          markingOpen: true,
          windowStart: null,
          windowEnd: null,
          error: CONNECTION_ERROR_MESSAGE,
        };
      }
      console.warn('Could not load class students:', error);
      return {
        groups: [],
        todayDate,
        markingOpen: true,
        windowStart: null,
        windowEnd: null,
      };
    }

    const rows = Array.isArray(data) ? (data as ClassStudentRow[]) : [];
    const groupMap = new Map<string, ClassStudentGroup>();

    let markingOpen = true;
    let foundMarkingOpen = false;
    let windowStart: string | null = null;
    let windowEnd: string | null = null;

    rows.forEach((row) => {
      if (!row) return;

      if (!foundMarkingOpen && typeof row.out_marking_open === 'boolean') {
        markingOpen = row.out_marking_open;
        foundMarkingOpen = true;
      }
      if (!windowStart && row.out_window_start) {
        windowStart = String(row.out_window_start);
      }
      if (!windowEnd && row.out_window_end) {
        windowEnd = String(row.out_window_end);
      }

      if (!row.out_class_id || !row.out_student_id) return;
      let group = groupMap.get(row.out_class_id);
      if (!group) {
        group = {
          classId: row.out_class_id,
          className: row.out_class_name || 'Class',
          students: [],
        };
        groupMap.set(row.out_class_id, group);
      }
      const rawStatus = row.out_status;
      const status: StudentAttendanceStatus | null =
        rawStatus === 'present' ||
        rawStatus === 'absent' ||
        rawStatus === 'late' ||
        rawStatus === 'leave'
          ? rawStatus
          : null;

      group.students.push({
        studentId: row.out_student_id,
        studentName: row.out_student_name || 'Student',
        rollNo: row.out_roll_no ?? null,
        status,
      });
    });

    return {
      groups: Array.from(groupMap.values()),
      todayDate,
      markingOpen,
      windowStart,
      windowEnd,
    };
  } catch (err: any) {
    if (isConnectionError(err)) {
      return {
        groups: [],
        todayDate,
        markingOpen: true,
        windowStart: null,
        windowEnd: null,
        error: CONNECTION_ERROR_MESSAGE,
      };
    }
    console.warn('Error in getClassStudents:', err);
    return {
      groups: [],
      todayDate,
      markingOpen: true,
      windowStart: null,
      windowEnd: null,
    };
  }
}

/**
 * Save student attendance marks for a class for today
 * using secure RPC mark_my_class_attendance(p_teacher_id, p_pin, p_class_id, p_date, p_marks)
 */
export async function markClassAttendance(params: {
  teacherId: string;
  timezone: string;
  classId: string;
  marks: Array<{ studentId: string; status: StudentAttendanceStatus }>;
  pin?: string;
  windowStart?: string | null;
  windowEnd?: string | null;
}): Promise<{
  success: boolean;
  error?: string;
}> {
  const todayDate = getTodayDateString(params.timezone);
  const session = getStoredSession();
  const pin = params.pin || session?.pin || '';

  if (!params.teacherId || !pin) {
    return {
      success: false,
      error: 'Your session has expired. Please sign in again.',
    };
  }

  try {
    const pMarks = params.marks.map((m) => ({
      student_id: m.studentId,
      status: m.status,
    }));

    const { data, error } = await gatewayRpc('mark_my_class_attendance', {
      p_teacher_id: params.teacherId,
      p_pin: pin,
      p_class_id: params.classId,
      p_date: todayDate,
      p_marks: pMarks,
    });

    if (error) {
      if (isConnectionError(error)) {
        return { success: false, error: CONNECTION_ERROR_MESSAGE };
      }
      console.warn('Could not save student attendance:', error);
      const serverMsg =
        typeof error === 'string'
          ? error.trim()
          : typeof error?.message === 'string'
            ? error.message.trim()
            : '';
      return {
        success: false,
        error: serverMsg || 'Something went wrong. Please try again.',
      };
    }

    const code = extractScalarText(data);
    if (code.startsWith('ok:')) {
      return { success: true };
    }
    if (code === 'invalid') {
      return {
        success: false,
        error: 'Your session has expired. Please sign in again.',
      };
    }
    if (code === 'not_today') {
      return {
        success: false,
        error: 'Attendance can only be marked for today.',
      };
    }
    if (code === 'not_your_class') {
      return {
        success: false,
        error: 'This is not your class.',
      };
    }
    if (code === 'outside_time') {
      return {
        success: false,
        error: buildMarkingWindowMessage(params.windowStart, params.windowEnd),
      };
    }
    if (code === 'invalid_status') {
      return {
        success: false,
        error: 'Server rejected this attendance status (invalid_status). Note: the deployed mark_my_class_attendance RPC may not yet accept "leave".',
      };
    }

    return {
      success: false,
      error: code ? `Could not save attendance (${code}).` : 'Something went wrong. Please try again.',
    };
  } catch (err: any) {
    if (isConnectionError(err)) {
      return { success: false, error: CONNECTION_ERROR_MESSAGE };
    }
    console.warn('Error in markClassAttendance:', err);
    return {
      success: false,
      error: 'Something went wrong. Please try again.',
    };
  }
}
