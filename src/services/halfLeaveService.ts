import { gatewayRpc, isConnectionError, CONNECTION_ERROR_MESSAGE } from '../lib/supabase';
import { getStoredSession } from './authService';
import {
  getTeacherArrangementsByDate,
  getTeacherDefaultTimetable,
  getTeacherTodayTimetable,
} from './timetableService';
import { getCurrentSchoolTime, getTodayDateString } from '../utils/dateUtils';
import { extractFormattedWorkingDays } from '../utils/workingDays';
import { isActiveScheduleRow } from '../utils/timetableCleaner';

export type HalfLeaveStatus = 'pending' | 'applied' | 'approved' | 'rejected' | 'cancelled' | null;

export interface HalfLeaveInfo {
  status: HalfLeaveStatus;
  fromPeriod: number | null;
  requiresApproval: boolean;
  currentFromPeriod: number | null;
  dayOver: boolean;
  periodsLeft: number;
  canCancel: boolean;
  inSchoolTime: boolean;
  workingDays?: string;
}

export interface HalfLeavePeriodItem {
  periodNumber: number;
  startTime: string;
  endTime: string;
  className: string;
  subjectName: string;
  coveringForName: string | null;
}

export type ApplyHalfLeaveResultCode =
  | 'applied'
  | 'pending'
  | 'not_present'
  | 'already'
  | 'no_timetable'
  | 'day_over'
  | 'nothing_left'
  | 'too_early'
  | 'invalid'
  | 'connection_error';

export type CancelHalfLeaveResultCode = 'cancelled' | 'too_late' | 'none' | 'invalid' | 'connection_error';

export interface HalfLeaveActionResult<TCode extends string> {
  code: TCode;
  error?: string;
}

function extractHalfLeaveError(source: unknown, rpcName?: string): string | undefined {
  if (!source) return undefined;
  let clean: string | undefined;
  if (typeof source === 'string') {
    const trimmed = source.trim();
    if (trimmed && trimmed !== CONNECTION_ERROR_MESSAGE) clean = trimmed;
  } else if (typeof source === 'object' && !Array.isArray(source)) {
    const obj = source as Record<string, any>;
    for (const key of ['error', 'message', 'reason', 'detail', 'details', 'hint']) {
      const val = obj[key];
      if (typeof val === 'string' && val.trim() && val.trim() !== CONNECTION_ERROR_MESSAGE) {
        clean = val.trim();
        break;
      }
    }
  }
  if (!clean) return undefined;
  if (rpcName && clean.toLowerCase().includes('rpc_not_allowed')) {
    return `Server RPC blocked (rpc_not_allowed): ${rpcName} is not allowed in the Edge Function api gateway.`;
  }
  return clean;
}

function extractScalarText(data: unknown, fallback: string): string {
  if (typeof data === 'string') {
    return data.trim().toLowerCase();
  }
  if (Array.isArray(data) && data.length > 0) {
    const first = data[0];
    if (typeof first === 'string') {
      return first.trim().toLowerCase();
    }
    if (first && typeof first === 'object') {
      const obj = first as Record<string, unknown>;
      for (const key of ['out_result', 'result', 'status', 'code', 'out_status']) {
        if (typeof obj[key] === 'string' && String(obj[key]).trim()) {
          return String(obj[key]).trim().toLowerCase();
        }
      }
      const vals = Object.values(obj);
      if (vals.length > 0 && typeof vals[0] === 'string') {
        return vals[0].trim().toLowerCase();
      }
    }
  }
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    for (const key of ['out_result', 'result', 'status', 'code', 'out_status']) {
      if (typeof obj[key] === 'string' && String(obj[key]).trim()) {
        return String(obj[key]).trim().toLowerCase();
      }
    }
  }
  return fallback;
}

export async function getMyHalfLeave(): Promise<{
  info: HalfLeaveInfo | null;
  error?: string;
}> {
  const session = getStoredSession();
  const phone = session?.whatsappNumber || '';
  const pin = session?.pin || '';

  if (!phone || !pin) {
    return { info: null, error: 'Please sign in again.' };
  }

  try {
    const { data, error } = await gatewayRpc('get_my_half_leave', {
      p_phone: phone,
      p_pin: pin,
    });

    if (error) {
      console.warn('Could not load half leave status:', error);
      return {
        info: null,
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : extractHalfLeaveError(error, 'get_my_half_leave') ||
            'Could not check half leave right now (get_my_half_leave). Please try again.',
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      return {
        info: {
          status: null,
          fromPeriod: null,
          requiresApproval: false,
          currentFromPeriod: null,
          dayOver: false,
          periodsLeft: 0,
          canCancel: false,
          inSchoolTime: false,
        },
      };
    }

    if (row.ok === false || row.success === false) {
      return {
        info: null,
        error:
          extractHalfLeaveError(row, 'get_my_half_leave') ||
          'Could not check half leave right now (get_my_half_leave). Please try again.',
      };
    }

    const extractedWorkingDays = extractFormattedWorkingDays(row);
    return {
      info: {
        status: (row.out_status as HalfLeaveStatus) ?? null,
        fromPeriod: row.out_from_period ?? null,
        requiresApproval: Boolean(row.out_requires_approval),
        currentFromPeriod: row.out_current_from_period ?? null,
        dayOver: Boolean(row.out_day_over),
        periodsLeft: Number(row.out_periods_left ?? 0),
        canCancel: Boolean(row.out_can_cancel),
        inSchoolTime: Boolean(row.out_in_school_time),
        ...(extractedWorkingDays ? { workingDays: extractedWorkingDays } : {}),
      },
    };
  } catch (err) {
    console.warn('Error loading half leave status:', err);
    return {
      info: null,
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : extractHalfLeaveError(err, 'get_my_half_leave') ||
          'Could not check half leave right now (get_my_half_leave). Please try again.',
    };
  }
}

export async function getMyHalfLeavePeriods(): Promise<{
  periods: HalfLeavePeriodItem[];
  error?: string;
}> {
  const session = getStoredSession();
  const phone = session?.whatsappNumber || '';
  const pin = session?.pin || '';

  if (!phone || !pin) {
    return { periods: [], error: 'Please sign in again.' };
  }

  try {
    const { data, error } = await gatewayRpc('get_my_half_leave_periods', {
      p_phone: phone,
      p_pin: pin,
    });

    if (error) {
      console.warn('Could not load half leave periods:', error);
      return {
        periods: [],
        error: isConnectionError(error)
          ? CONNECTION_ERROR_MESSAGE
          : extractHalfLeaveError(error, 'get_my_half_leave_periods') ||
            'Could not load your remaining periods (get_my_half_leave_periods). Please try again.',
      };
    }

    const firstObj = Array.isArray(data) ? data[0] : data;
    if (firstObj && typeof firstObj === 'object' && (firstObj.ok === false || firstObj.success === false)) {
      return {
        periods: [],
        error:
          extractHalfLeaveError(firstObj, 'get_my_half_leave_periods') ||
          'Could not load your remaining periods (get_my_half_leave_periods). Please try again.',
      };
    }

    const todayDate = getTodayDateString(session?.schoolTimezone || 'UTC');
    const rows = Array.isArray(data) ? data : Array.isArray((data as any)?.periods) ? (data as any).periods : [];
    const seen = new Set<string>();
    const periods: HalfLeavePeriodItem[] = [];

    rows.forEach((row: any) => {
      if (!isActiveScheduleRow(row, todayDate)) return;
      const periodNumber = Number(row.out_period_number ?? row.period_number ?? 1);
      const startTime = (row.out_period_start ?? row.start_time)
        ? String(row.out_period_start ?? row.start_time).slice(0, 5)
        : '--:--';
      const endTime = (row.out_period_end ?? row.end_time)
        ? String(row.out_period_end ?? row.end_time).slice(0, 5)
        : '--:--';
      const className = String(row.out_class_name ?? row.class_name ?? '').trim() || 'Assigned Class';
      const subjectName = String(row.out_subject_name ?? row.subject_name ?? '').trim() || 'Class Period';
      const coveringForName = row.out_covering_for_name ?? row.covering_for_name ?? null;
      const key = `${periodNumber}|${startTime}|${className.toLowerCase()}|${subjectName.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);

      periods.push({
        periodNumber,
        startTime,
        endTime,
        className,
        subjectName,
        coveringForName,
      });
    });

    periods.sort((a, b) => a.periodNumber - b.periodNumber || a.startTime.localeCompare(b.startTime));

    return { periods };
  } catch (err) {
    console.warn('Error loading half leave periods:', err);
    return {
      periods: [],
      error: isConnectionError(err)
        ? CONNECTION_ERROR_MESSAGE
        : extractHalfLeaveError(err, 'get_my_half_leave_periods') ||
          'Could not load your remaining periods (get_my_half_leave_periods). Please try again.',
    };
  }
}

function parseTimeToMinutes(raw: string): number | null {
  const match = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function isPeriodRemainingAtTime(
  startTime: string,
  endTime: string,
  nowTimeHHMM: string
): boolean {
  const nowMin = parseTimeToMinutes(nowTimeHHMM);
  if (nowMin === null) return true;
  const endMin = parseTimeToMinutes(endTime);
  if (endMin !== null) {
    return endMin > nowMin;
  }
  const startMin = parseTimeToMinutes(startTime);
  if (startMin !== null) {
    return startMin >= nowMin;
  }
  return true;
}

/**
 * Resolves remaining periods today for Half Leave by combining get_my_half_leave_periods
 * with today's assigned timetable/arrangements/default schedule so future periods today
 * always appear even if cached/server working_days lags behind.
 */
export async function getRemainingPeriodsForHalfLeave(params: {
  schoolId: string;
  teacherId: string;
  timezone: string;
}): Promise<{
  info: HalfLeaveInfo | null;
  periods: HalfLeavePeriodItem[];
  usedTimetableFallback: boolean;
  error?: string;
}> {
  const todayDate = getTodayDateString(params.timezone);
  const nowTime = getCurrentSchoolTime(params.timezone).timeString;

  const [infoSettled, hlPeriodsSettled, todayTtSettled, defaultTtSettled, arrSettled] =
    await Promise.allSettled([
      getMyHalfLeave(),
      getMyHalfLeavePeriods(),
      getTeacherTodayTimetable({
        schoolId: params.schoolId,
        teacherId: params.teacherId,
        timezone: params.timezone,
      }),
      getTeacherDefaultTimetable({
        schoolId: params.schoolId,
        teacherId: params.teacherId,
        timezone: params.timezone,
      }),
      getTeacherArrangementsByDate({
        schoolId: params.schoolId,
        teacherId: params.teacherId,
        timezone: params.timezone,
        date: todayDate,
      }),
    ]);

  let info: HalfLeaveInfo | null =
    infoSettled.status === 'fulfilled' ? infoSettled.value.info : null;
  const infoError =
    infoSettled.status === 'fulfilled'
      ? infoSettled.value.error
      : 'Could not check half leave right now. Please try again.';

  const rpcPeriods: HalfLeavePeriodItem[] =
    hlPeriodsSettled.status === 'fulfilled' && !hlPeriodsSettled.value.error
      ? hlPeriodsSettled.value.periods
      : [];

  const mergedMap = new Map<string, HalfLeavePeriodItem>();
  const upsertPeriod = (item: HalfLeavePeriodItem) => {
    const key = `${item.periodNumber}::${item.startTime}`;
    const existing = mergedMap.get(key);
    if (!existing) {
      mergedMap.set(key, item);
      return;
    }
    mergedMap.set(key, {
      ...existing,
      coveringForName: existing.coveringForName || item.coveringForName,
      className:
        existing.className && existing.className !== 'Assigned Class'
          ? existing.className
          : item.className,
      subjectName:
        existing.subjectName && existing.subjectName !== 'Class Period'
          ? existing.subjectName
          : item.subjectName,
    });
  };

  rpcPeriods.forEach(upsertPeriod);

  const todayRows =
    todayTtSettled.status === 'fulfilled' && !todayTtSettled.value.error
      ? todayTtSettled.value.periods
      : [];
  const coveredPeriodNumbers = new Set<number>();

  for (const row of todayRows) {
    if (row.isCovered) {
      coveredPeriodNumbers.add(row.periodNumber);
      continue;
    }
    if (!isPeriodRemainingAtTime(row.startTime, row.endTime, nowTime)) continue;
    upsertPeriod({
      periodNumber: row.periodNumber,
      startTime: row.startTime,
      endTime: row.endTime,
      className: row.className,
      subjectName: row.subjectName,
      coveringForName: row.isCovering ? row.originalTeacherName || 'Absent Teacher' : null,
    });
  }

  const arrRows =
    arrSettled.status === 'fulfilled' && !arrSettled.value.error
      ? arrSettled.value.arrangements
      : [];
  for (const arr of arrRows) {
    if (!isPeriodRemainingAtTime(arr.startTime, arr.endTime, nowTime)) continue;
    upsertPeriod({
      periodNumber: arr.periodNumber,
      startTime: arr.startTime,
      endTime: arr.endTime,
      className: arr.className,
      subjectName: arr.subjectName,
      coveringForName: arr.coveringForName || 'Absent Teacher',
    });
  }

  // Also include remaining periods from default timetable when not marked covered in daily timetable
  const defaultRows =
    defaultTtSettled.status === 'fulfilled' && !defaultTtSettled.value.error
      ? defaultTtSettled.value.periods
      : [];
  for (const def of defaultRows) {
    if (coveredPeriodNumbers.has(def.periodNumber)) continue;
    if (!isPeriodRemainingAtTime(def.startTime, def.endTime, nowTime)) continue;
    upsertPeriod({
      periodNumber: def.periodNumber,
      startTime: def.startTime,
      endTime: def.endTime,
      className: def.className,
      subjectName: def.subjectName,
      coveringForName: null,
    });
  }

  const mergedPeriods = Array.from(mergedMap.values()).sort(
    (a, b) => a.periodNumber - b.periodNumber || a.startTime.localeCompare(b.startTime)
  );
  const usedTimetableFallback = rpcPeriods.length === 0 && mergedPeriods.length > 0;

  if (mergedPeriods.length > 0) {
    info = {
      status: info?.status ?? null,
      fromPeriod: info?.fromPeriod ?? null,
      requiresApproval: info?.requiresApproval ?? false,
      currentFromPeriod: info?.currentFromPeriod ?? mergedPeriods[0].periodNumber,
      dayOver: false,
      periodsLeft: Math.max(info?.periodsLeft ?? 0, mergedPeriods.length),
      canCancel: info?.canCancel ?? false,
      inSchoolTime: info?.inSchoolTime ?? true,
      ...(info?.workingDays ? { workingDays: info.workingDays } : {}),
    };
  }

  const periodsError =
    (hlPeriodsSettled.status === 'fulfilled' ? hlPeriodsSettled.value.error : undefined) ||
    (todayTtSettled.status === 'fulfilled' ? todayTtSettled.value.error : undefined) ||
    (defaultTtSettled.status === 'fulfilled' ? defaultTtSettled.value.error : undefined);

  return {
    info,
    periods: mergedPeriods,
    usedTimetableFallback,
    error: !info && infoError ? infoError : mergedPeriods.length === 0 ? periodsError : undefined,
  };
}

export async function applyMyHalfLeave(): Promise<HalfLeaveActionResult<ApplyHalfLeaveResultCode>> {
  const session = getStoredSession();
  const phone = session?.whatsappNumber || '';
  const pin = session?.pin || '';

  if (!phone || !pin) {
    return { code: 'invalid', error: 'Please sign in again.' };
  }

  try {
    const { data, error } = await gatewayRpc('apply_my_half_leave', {
      p_phone: phone,
      p_pin: pin,
    });

    if (error) {
      console.warn('Could not apply half leave:', error);
      return isConnectionError(error)
        ? { code: 'connection_error', error: CONNECTION_ERROR_MESSAGE }
        : { code: 'invalid', error: extractHalfLeaveError(error, 'apply_my_half_leave') };
    }

    const result = extractScalarText(data, 'invalid');
    const allowed: ApplyHalfLeaveResultCode[] = [
      'applied',
      'pending',
      'not_present',
      'already',
      'no_timetable',
      'day_over',
      'nothing_left',
      'too_early',
      'invalid',
    ];
    const row = Array.isArray(data) ? data[0] : data;
    const rowError = extractHalfLeaveError(row, 'apply_my_half_leave');
    const code = allowed.includes(result as ApplyHalfLeaveResultCode)
      ? (result as ApplyHalfLeaveResultCode)
      : 'invalid';
    return { code, ...(rowError ? { error: rowError } : {}) };
  } catch (err) {
    console.warn('Error applying half leave:', err);
    return isConnectionError(err)
      ? { code: 'connection_error', error: CONNECTION_ERROR_MESSAGE }
      : { code: 'invalid', error: extractHalfLeaveError(err, 'apply_my_half_leave') };
  }
}

export async function cancelMyHalfLeave(): Promise<HalfLeaveActionResult<CancelHalfLeaveResultCode>> {
  const session = getStoredSession();
  const phone = session?.whatsappNumber || '';
  const pin = session?.pin || '';

  if (!phone || !pin) {
    return { code: 'invalid', error: 'Please sign in again.' };
  }

  try {
    const { data, error } = await gatewayRpc('cancel_my_half_leave', {
      p_phone: phone,
      p_pin: pin,
    });

    if (error) {
      console.warn('Could not cancel half leave:', error);
      return isConnectionError(error)
        ? { code: 'connection_error', error: CONNECTION_ERROR_MESSAGE }
        : { code: 'invalid', error: extractHalfLeaveError(error, 'cancel_my_half_leave') };
    }

    const result = extractScalarText(data, 'invalid');
    const allowed: CancelHalfLeaveResultCode[] = ['cancelled', 'too_late', 'none', 'invalid'];
    const row = Array.isArray(data) ? data[0] : data;
    const rowError = extractHalfLeaveError(row, 'cancel_my_half_leave');
    const code = allowed.includes(result as CancelHalfLeaveResultCode)
      ? (result as CancelHalfLeaveResultCode)
      : 'invalid';
    return { code, ...(rowError ? { error: rowError } : {}) };
  } catch (err) {
    console.warn('Error cancelling half leave:', err);
    return isConnectionError(err)
      ? { code: 'connection_error', error: CONNECTION_ERROR_MESSAGE }
      : { code: 'invalid', error: extractHalfLeaveError(err, 'cancel_my_half_leave') };
  }
}
