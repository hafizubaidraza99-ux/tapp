import { gatewayRpc, isConnectionError, CONNECTION_ERROR_MESSAGE } from '../lib/supabase';
import { getTodayDateString, getDayOfWeekInTimezone } from '../utils/dateUtils';
import { buildScheduleDedupeKey, isActiveScheduleRow } from '../utils/timetableCleaner';
import { isWorkingDayOnDate } from '../utils/workingDays';
import { getStoredSession } from './authService';

export interface DisplayPeriodItem {
  id: string;
  periodNumber: number;
  periodName?: string;
  startTime: string;
  endTime: string;
  subjectName: string;
  className: string;
  isCovering: boolean; // teacher is covering this period for someone else
  isCovered: boolean;  // someone else is covering this period for the teacher
  originalTeacherName?: string;
  coveringTeacherName?: string;
  notes?: string;
  coverStatus?: string;
}

export interface DefaultPeriodItem {
  id: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  className: string;
}

export interface ArrangementPeriodItem {
  id: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  className: string;
  coveringForName: string;
}

export interface ClassTimetableDetailItem {
  id: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  teacherName: string;
  className: string;
}

export interface ClassArrangementItem {
  id: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  className: string;
  absentTeacherName: string;
  coveringTeacherName: string;
  coverStatus: string;
}

export interface PaperDutyItem {
  id: string;
  className: string;
  periodNumber: number;
}

function getIsoDateJsDay(isoDate: string): number {
  const parts = isoDate.slice(0, 10).split('-').map(Number);
  if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
    return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0)).getUTCDay();
  }
  return 0;
}

/**
 * Fetch default timetable for the current teacher using secure RPC get_my_default_timetable (phone + PIN)
 */
export async function getTeacherDefaultTimetable(params: {
  schoolId: string;
  teacherId: string;
  timezone: string;
  workingDays?: string;
  date?: string;
}): Promise<{
  periods: DefaultPeriodItem[];
  todayDate: string;
  dayName: string;
  isNonWorkingDay?: boolean;
  error?: string;
}> {
  const todayDate = params.date
    ? params.date.slice(0, 10)
    : getTodayDateString(params.timezone);
  const dayOfWeek = params.date
    ? getIsoDateJsDay(todayDate)
    : getDayOfWeekInTimezone(params.timezone);
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayName = dayNames[dayOfWeek] || 'Today';

  if (params.workingDays && !isWorkingDayOnDate(params.workingDays, todayDate)) {
    return { periods: [], todayDate, dayName, isNonWorkingDay: true };
  }

  const session = getStoredSession();
  const phone = session?.whatsappNumber || '';
  const pin = session?.pin || '';

  if (!phone || !pin) {
    return { periods: [], todayDate, dayName, error: 'Please sign in again to view timetable.' };
  }

  try {
    const { data: rpcData, error: rpcError } = await gatewayRpc('get_my_default_timetable', {
      p_phone: phone,
      p_pin: pin,
    });

    if (rpcError) {
      console.warn('Could not query get_my_default_timetable:', rpcError.message);
      return {
        periods: [],
        todayDate,
        dayName,
        error: isConnectionError(rpcError)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load your timetable. Please try again.',
      };
    }

    const rows = Array.isArray(rpcData) ? rpcData : [];
    const seenKeys = new Set<string>();
    const resultPeriods: DefaultPeriodItem[] = [];

    rows.forEach((row: any) => {
      if (!isActiveScheduleRow(row)) return;
      const rowDay =
        row.out_weekday ?? row.weekday ?? row.day_of_week ?? row.iso_weekday ?? row.day;
      if (
        rowDay !== null &&
        rowDay !== undefined &&
        String(rowDay).trim() !== '' &&
        !isWorkingDayOnDate(rowDay as string | number, todayDate)
      ) {
        return;
      }
      const startTime = row.out_period_start ? String(row.out_period_start).slice(0, 5) : '--:--';
      const endTime = row.out_period_end ? String(row.out_period_end).slice(0, 5) : '--:--';
      const periodNumber = Number(row.out_period_number || 1);
      const subjectName = String(row.out_subject_name || 'Class Period').trim();
      const className = String(row.out_class_name || 'Assigned Class').trim();

      const key = buildScheduleDedupeKey({
        periodNumber,
        className,
        subjectName,
        startTime,
      });
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      resultPeriods.push({
        id: row.out_id || `${periodNumber}-${className}`,
        periodNumber,
        startTime,
        endTime,
        subjectName,
        className,
      });
    });

    resultPeriods.sort((a, b) => a.periodNumber - b.periodNumber || a.startTime.localeCompare(b.startTime));

    return { periods: resultPeriods, todayDate, dayName, isNonWorkingDay: false };
  } catch (err: any) {
    console.warn('Error in getTeacherDefaultTimetable:', err);
    return {
      periods: [],
      todayDate,
      dayName,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load your timetable. Please try again.',
    };
  }
}

/**
 * Fetch today's arrangement (cover) periods for the current teacher using secure RPC get_my_arrangements (phone + PIN)
 */
export async function getTeacherArrangements(params: {
  schoolId: string;
  teacherId: string;
  timezone: string;
}): Promise<{
  arrangements: ArrangementPeriodItem[];
  error?: string;
}> {
  const session = getStoredSession();
  const phone = session?.whatsappNumber || '';
  const pin = session?.pin || '';

  if (!phone || !pin) {
    return { arrangements: [], error: 'Please sign in again to view arrangements.' };
  }

  try {
    const { data: rpcData, error: rpcError } = await gatewayRpc('get_my_arrangements', {
      p_phone: phone,
      p_pin: pin,
    });

    if (rpcError) {
      console.warn('Could not query get_my_arrangements:', rpcError.message);
      return {
        arrangements: [],
        error: isConnectionError(rpcError)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load arrangement periods. Please try again.',
      };
    }

    const todayDate = getTodayDateString(params.timezone);
    const rows = Array.isArray(rpcData) ? rpcData : [];
    const seenKeys = new Set<string>();
    const resultArrangements: ArrangementPeriodItem[] = [];

    rows.forEach((row: any) => {
      if (!isActiveScheduleRow(row, todayDate)) return;
      const startTime = row.out_period_start ? String(row.out_period_start).slice(0, 5) : '--:--';
      const endTime = row.out_period_end ? String(row.out_period_end).slice(0, 5) : '--:--';
      const periodNumber = Number(row.out_period_number || 1);
      const subjectName = String(row.out_subject_name || 'Class Period').trim();
      const className = String(row.out_class_name || 'Assigned Class').trim();
      const coveringForName = String(
        row.out_original_teacher_name || row.out_teacher_name || row.out_original_teacher || 'Absent Teacher'
      ).trim();

      const key = buildScheduleDedupeKey({
        dateOrWeekday: todayDate,
        periodNumber,
        className,
        subjectName,
        teacherName: coveringForName,
        startTime,
      });
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      resultArrangements.push({
        id: row.out_id || `${periodNumber}-${className}`,
        periodNumber,
        startTime,
        endTime,
        subjectName,
        className,
        coveringForName,
      });
    });

    resultArrangements.sort((a, b) => a.periodNumber - b.periodNumber || a.startTime.localeCompare(b.startTime));

    return { arrangements: resultArrangements };
  } catch (err: any) {
    console.warn('Error in getTeacherArrangements:', err);
    return {
      arrangements: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load arrangement periods. Please try again.',
    };
  }
}

/**
 * Fetch arrangement (cover) periods for a specific date using secure RPC get_my_arrangements_by_date (phone + PIN + date)
 */
export async function getTeacherArrangementsByDate(params: {
  schoolId: string;
  teacherId: string;
  timezone: string;
  date: string;
}): Promise<{
  arrangements: ArrangementPeriodItem[];
  error?: string;
}> {
  const session = getStoredSession();
  const phone = session?.whatsappNumber || '';
  const pin = session?.pin || '';
  const targetDate = params.date || getTodayDateString(params.timezone);

  if (!phone || !pin) {
    return { arrangements: [], error: 'Please sign in again to view arrangement periods.' };
  }

  try {
    const { data: rpcData, error: rpcError } = await gatewayRpc('get_my_arrangements_by_date', {
      p_phone: phone,
      p_pin: pin,
      p_date: targetDate,
    });

    if (rpcError) {
      console.warn('Could not query get_my_arrangements_by_date:', rpcError.message);
      return {
        arrangements: [],
        error: isConnectionError(rpcError)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load arrangement periods. Please try again.',
      };
    }

    const rows = Array.isArray(rpcData) ? rpcData : [];
    const seenKeys = new Set<string>();
    const resultArrangements: ArrangementPeriodItem[] = [];

    rows.forEach((row: any) => {
      if (!isActiveScheduleRow(row, targetDate)) return;
      const startTime = row.out_period_start ? String(row.out_period_start).slice(0, 5) : '--:--';
      const endTime = row.out_period_end ? String(row.out_period_end).slice(0, 5) : '--:--';
      const periodNumber = Number(row.out_period_number || 1);
      const subjectName = String(row.out_subject_name || 'Class Period').trim();
      const className = String(row.out_class_name || 'Assigned Class').trim();
      const coveringForName = String(
        row.out_original_teacher_name || row.out_teacher_name || row.out_original_teacher || 'Absent Teacher'
      ).trim();

      const key = buildScheduleDedupeKey({
        dateOrWeekday: targetDate,
        periodNumber,
        className,
        subjectName,
        teacherName: coveringForName,
        startTime,
      });
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      resultArrangements.push({
        id: row.out_id || `${targetDate}-${periodNumber}-${className}`,
        periodNumber,
        startTime,
        endTime,
        subjectName,
        className,
        coveringForName,
      });
    });

    resultArrangements.sort((a, b) => a.periodNumber - b.periodNumber || a.startTime.localeCompare(b.startTime));

    return { arrangements: resultArrangements };
  } catch (err: any) {
    console.warn('Error in getTeacherArrangementsByDate:', err);
    return {
      arrangements: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load arrangement periods. Please try again.',
    };
  }
}

/**
 * Fetch head teacher's class timetable for today or a target date using secure RPC get_my_class_timetable (phone + PIN)
 */
export async function getTeacherClassTimetable(params: {
  schoolId: string;
  teacherId: string;
  timezone: string;
  date?: string;
}): Promise<{
  className: string;
  periods: ClassTimetableDetailItem[];
  hasAnyRows?: boolean;
  error?: string;
}> {
  const session = getStoredSession();
  const phone = session?.whatsappNumber || '';
  const pin = session?.pin || '';

  if (!phone || !pin) {
    return { className: '', periods: [], hasAnyRows: false, error: 'Please sign in again to view class timetable.' };
  }

  try {
    const { data: rpcData, error: rpcError } = await gatewayRpc('get_my_class_timetable', {
      p_phone: phone,
      p_pin: pin,
    });

    if (rpcError) {
      console.warn('Could not query get_my_class_timetable:', rpcError.message);
      return {
        className: '',
        periods: [],
        hasAnyRows: false,
        error: isConnectionError(rpcError)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load class timetable. Please try again.',
      };
    }

    const targetDate = params.date
      ? params.date.slice(0, 10)
      : getTodayDateString(params.timezone);
    const rows = Array.isArray(rpcData) ? rpcData : [];
    let className = 'Class Timetable';
    let hasAnyRows = false;
    const seenKeys = new Set<string>();
    const resultPeriods: ClassTimetableDetailItem[] = [];

    rows.forEach((row: any) => {
      if (!row || typeof row !== 'object') return;
      if (!isActiveScheduleRow(row)) return;
      hasAnyRows = true;
      if (row.out_class_name) {
        className = String(row.out_class_name).trim() || className;
      }
      if (!isActiveScheduleRow(row, targetDate)) return;
      const rowDay =
        row.out_weekday ?? row.weekday ?? row.day_of_week ?? row.iso_weekday ?? row.day;
      if (
        rowDay !== null &&
        rowDay !== undefined &&
        String(rowDay).trim() !== '' &&
        !isWorkingDayOnDate(rowDay as string | number, targetDate)
      ) {
        return;
      }
      const startTime = row.out_period_start ? String(row.out_period_start).slice(0, 5) : '--:--';
      const endTime = row.out_period_end ? String(row.out_period_end).slice(0, 5) : '--:--';
      const periodNumber = Number(row.out_period_number || 1);
      const subjectName = String(row.out_subject_name || 'Subject').trim();
      const teacherName = String(row.out_teacher_name || 'Teacher').trim();
      const rowClassName = String(row.out_class_name || className).trim();

      const key = buildScheduleDedupeKey({
        dateOrWeekday: targetDate,
        periodNumber,
        className: rowClassName,
        subjectName,
        teacherName,
        startTime,
      });
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      resultPeriods.push({
        id: row.out_id || `${periodNumber}-${rowClassName}`,
        periodNumber,
        startTime,
        endTime,
        subjectName,
        teacherName,
        className: rowClassName,
      });
    });

    resultPeriods.sort((a, b) => a.periodNumber - b.periodNumber || a.startTime.localeCompare(b.startTime));

    return { className, periods: resultPeriods, hasAnyRows };
  } catch (err: any) {
    console.warn('Error in getTeacherClassTimetable:', err);
    return {
      className: '',
      periods: [],
      hasAnyRows: false,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load class timetable. Please try again.',
    };
  }
}

/**
 * Fetch head teacher's class arrangement periods for today using secure RPC get_my_class_arrangements (phone + PIN)
 */
export async function getTeacherClassArrangements(params: {
  schoolId: string;
  teacherId: string;
  timezone: string;
}): Promise<{
  arrangements: ClassArrangementItem[];
  error?: string;
}> {
  const session = getStoredSession();
  const phone = session?.whatsappNumber || '';
  const pin = session?.pin || '';

  if (!phone || !pin) {
    return { arrangements: [], error: 'Please sign in again to view class arrangements.' };
  }

  try {
    const { data: rpcData, error: rpcError } = await gatewayRpc('get_my_class_arrangements', {
      p_phone: phone,
      p_pin: pin,
    });

    if (rpcError) {
      console.warn('Could not query get_my_class_arrangements:', rpcError.message);
      return {
        arrangements: [],
        error: isConnectionError(rpcError)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load class arrangements. Please try again.',
      };
    }

    const todayDate = getTodayDateString(params.timezone);
    const rows = Array.isArray(rpcData) ? rpcData : [];
    const seenKeys = new Set<string>();
    const resultArrangements: ClassArrangementItem[] = [];

    rows.forEach((row: any) => {
      if (!isActiveScheduleRow(row, todayDate)) return;
      const startTime = row.out_period_start ? String(row.out_period_start).slice(0, 5) : '--:--';
      const endTime = row.out_period_end ? String(row.out_period_end).slice(0, 5) : '--:--';
      const periodNumber = Number(row.out_period_number || 1);
      const subjectName = String(row.out_subject_name || 'Subject').trim();
      const className = String(row.out_class_name || 'Class').trim();
      const absentTeacherName = String(row.out_original_teacher_name || 'Teacher').trim();
      const coverStatus = row.out_cover_status || 'uncovered';
      const coveringTeacherName =
        coverStatus === 'covered' && row.out_assigned_teacher_name ? String(row.out_assigned_teacher_name).trim() : 'Uncovered';

      const key = buildScheduleDedupeKey({
        dateOrWeekday: todayDate,
        periodNumber,
        className,
        subjectName,
        teacherName: absentTeacherName,
        startTime,
      });
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      resultArrangements.push({
        id: row.out_id || `${periodNumber}-${className}`,
        periodNumber,
        startTime,
        endTime,
        subjectName,
        className,
        absentTeacherName,
        coveringTeacherName,
        coverStatus,
      });
    });

    resultArrangements.sort((a, b) => a.periodNumber - b.periodNumber || a.startTime.localeCompare(b.startTime));

    return { arrangements: resultArrangements };
  } catch (err: any) {
    console.warn('Error in getTeacherClassArrangements:', err);
    return {
      arrangements: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load class arrangements. Please try again.',
    };
  }
}

/**
 * Fetch head teacher's class arrangement periods for a specific date using secure RPC get_my_class_arrangements_by_date (phone + PIN + date)
 */
export async function getClassArrangementsByDate(date: string): Promise<{
  arrangements: ClassArrangementItem[];
  error?: string;
}> {
  const session = getStoredSession();
  const phone = session?.whatsappNumber || '';
  const pin = session?.pin || '';
  const targetDate = date || getTodayDateString(session?.schoolTimezone || 'UTC');

  if (!phone || !pin) {
    return { arrangements: [], error: 'Please sign in again to view class arrangements.' };
  }

  try {
    const { data: rpcData, error: rpcError } = await gatewayRpc('get_my_class_arrangements_by_date', {
      p_phone: phone,
      p_pin: pin,
      p_date: targetDate,
    });

    if (rpcError) {
      console.warn('Could not query get_my_class_arrangements_by_date:', rpcError.message);
      return {
        arrangements: [],
        error: isConnectionError(rpcError)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load class arrangements. Please try again.',
      };
    }

    const rows = Array.isArray(rpcData) ? rpcData : [];
    const seenKeys = new Set<string>();
    const resultArrangements: ClassArrangementItem[] = [];

    rows.forEach((row: any) => {
      if (!isActiveScheduleRow(row, targetDate)) return;
      const startTime = row.out_period_start ? String(row.out_period_start).slice(0, 5) : '--:--';
      const endTime = row.out_period_end ? String(row.out_period_end).slice(0, 5) : '--:--';
      const periodNumber = Number(row.out_period_number || 1);
      const subjectName = String(row.out_subject_name || 'Subject').trim();
      const className = String(row.out_class_name || 'Class').trim();
      const absentTeacherName = String(row.out_original_teacher_name || 'Teacher').trim();
      const coverStatus = row.out_cover_status || 'uncovered';
      const coveringTeacherName =
        coverStatus === 'covered' && row.out_assigned_teacher_name
          ? String(row.out_assigned_teacher_name).trim()
          : 'Uncovered';

      const key = buildScheduleDedupeKey({
        dateOrWeekday: targetDate,
        periodNumber,
        className,
        subjectName,
        teacherName: absentTeacherName,
        startTime,
      });
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      resultArrangements.push({
        id: row.out_id || `${targetDate}-${periodNumber}-${className}`,
        periodNumber,
        startTime,
        endTime,
        subjectName,
        className,
        absentTeacherName,
        coveringTeacherName,
        coverStatus,
      });
    });

    resultArrangements.sort((a, b) => a.periodNumber - b.periodNumber || a.startTime.localeCompare(b.startTime));

    return { arrangements: resultArrangements };
  } catch (err: any) {
    console.warn('Error in getClassArrangementsByDate:', err);
    return {
      arrangements: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load class arrangements. Please try again.',
    };
  }
}

/**
 * Fetch today's timetable for the current teacher using secure RPC get_my_timetable.
 * (Retained for backward compatibility if needed)
 */
export async function getTeacherTodayTimetable(params: {
  schoolId: string;
  teacherId: string;
  timezone: string;
  date?: string;
}): Promise<{
  periods: DisplayPeriodItem[];
  todayDate: string;
  dayName: string;
  error?: string;
}> {
  const todayDate = params.date
    ? params.date.slice(0, 10)
    : getTodayDateString(params.timezone);
  const dayOfWeek = params.date
    ? getIsoDateJsDay(todayDate)
    : getDayOfWeekInTimezone(params.timezone);
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayName = dayNames[dayOfWeek] || 'Today';

  const session = getStoredSession();
  const pin = session?.pin || '';

  try {
    const { data: rpcData, error: rpcError } = await gatewayRpc('get_my_timetable', {
      p_teacher_id: params.teacherId,
      p_pin: pin,
      p_date: todayDate,
    });

    if (rpcError) {
      return {
        periods: [],
        todayDate,
        dayName,
        error: isConnectionError(rpcError)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load your timetable. Please try again.',
      };
    }

    const rows = Array.isArray(rpcData) ? rpcData : [];
    const seenKeys = new Set<string>();
    const resultPeriods: DisplayPeriodItem[] = [];

    rows.forEach((row: any) => {
      if (!isActiveScheduleRow(row, todayDate)) return;
      const coverStatus = row.out_cover_status || 'regular';
      const isCovering = coverStatus === 'covered' && row.out_assigned_teacher_id === params.teacherId;
      const isCovered = coverStatus === 'covered' && row.out_original_teacher_id === params.teacherId && row.out_assigned_teacher_id !== params.teacherId;
      const originalTeacherName = row.out_original_teacher_name || undefined;
      const coveringTeacherName = isCovered ? row.out_assigned_teacher_name : undefined;

      const startTime = row.out_period_start ? String(row.out_period_start).slice(0, 5) : '--:--';
      const endTime = row.out_period_end ? String(row.out_period_end).slice(0, 5) : '--:--';
      const periodNumber = Number(row.out_period_number || 1);
      const subjectName = String(row.out_subject_name || 'Class Period').trim();
      const className = String(row.out_class_name || 'Assigned Class').trim();

      const key = buildScheduleDedupeKey({
        dateOrWeekday: row.out_date || todayDate,
        periodNumber,
        className,
        subjectName,
        teacherName: isCovering ? originalTeacherName : params.teacherId,
        startTime,
      });
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      resultPeriods.push({
        id: row.out_id || `${row.out_date || todayDate}-${periodNumber}`,
        periodNumber,
        periodName: undefined,
        startTime,
        endTime,
        subjectName,
        className,
        isCovering,
        isCovered,
        originalTeacherName,
        coveringTeacherName,
        coverStatus,
      });
    });

    resultPeriods.sort((a, b) => a.periodNumber - b.periodNumber || a.startTime.localeCompare(b.startTime));

    return {
      periods: resultPeriods,
      todayDate,
      dayName,
    };
  } catch (err: any) {
    return {
      periods: [],
      todayDate,
      dayName,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load your timetable. Please try again.',
    };
  }
}

/**
 * Fetch today's paper duty assignments for the current teacher using secure RPC get_my_paper_duty (phone + PIN)
 */
export async function getTeacherPaperDuty(): Promise<{
  duties: PaperDutyItem[];
  error?: string;
}> {
  const session = getStoredSession();
  const phone = session?.whatsappNumber || '';
  const pin = session?.pin || '';

  if (!phone || !pin) {
    return { duties: [] };
  }

  try {
    const { data: rpcData, error: rpcError } = await gatewayRpc('get_my_paper_duty', {
      p_phone: phone,
      p_pin: pin,
    });

    if (rpcError) {
      console.warn('Could not query get_my_paper_duty:', rpcError.message);
      return {
        duties: [],
        error: isConnectionError(rpcError)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load paper duty.',
      };
    }

    const todayDate = getTodayDateString(session?.schoolTimezone || 'UTC');
    const rows = Array.isArray(rpcData) ? rpcData : [];
    const seenDutyKeys = new Set<string>();
    const duties: PaperDutyItem[] = [];

    rows.forEach((row: any, idx: number) => {
      if (!isActiveScheduleRow(row, todayDate)) return;
      const className = String(row.out_class_name || 'Class').trim();
      const periodNumber = Number(row.out_period_number ?? 1);
      const key = `${periodNumber}|${className.toLowerCase()}`;
      if (seenDutyKeys.has(key)) return;
      seenDutyKeys.add(key);

      duties.push({
        id: `${className || 'class'}-${periodNumber}-${idx}`,
        className,
        periodNumber,
      });
    });

    duties.sort((a, b) => a.periodNumber - b.periodNumber || a.className.localeCompare(b.className));

    return { duties };
  } catch (err: any) {
    console.warn('Error in getTeacherPaperDuty:', err);
    return {
      duties: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : 'Could not load paper duty.',
    };
  }
}
