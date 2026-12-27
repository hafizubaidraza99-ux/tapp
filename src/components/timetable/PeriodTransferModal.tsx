import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  RefreshCw,
  AlertCircle,
  Check,
  X,
  CheckCircle2,
  XCircle,
  Clock3,
  Send,
  UserCheck,
} from 'lucide-react';
import {
  IncomingTransferRequest,
  OutgoingTransferRequest,
  TransferPeriodItem,
  TransferRequestStatus,
  TransferTeacherOption,
} from '../../types';
import {
  getMyPeriodsForTransfer,
  getTeachersForTransfer,
  requestPeriodTransfer,
  getMyTransferRequests,
  decidePeriodTransfer,
  cancelPeriodTransfer,
} from '../../services/teacherService';
import {
  getTeacherDefaultTimetable,
  getTeacherTodayTimetable,
  DefaultPeriodItem,
} from '../../services/timetableService';
import { fetchFreshTeacherProfile, getStoredSession } from '../../services/authService';
import { getSavedSchoolTimezone, getSchoolDetails } from '../../services/schoolService';
import { isPeriodRemainingAtTime } from '../../services/halfLeaveService';
import {
  formatFriendlyDate,
  formatVacationDate,
  getCurrentSchoolTime,
  getDayOfWeekInTimezone,
  getTodayDateString,
} from '../../utils/dateUtils';
import { formatWorkingDaysLabel, parseWorkingDayIndexes } from '../../utils/workingDays';

const TRANSFER_RPC_TIMEOUT_MS = 10000;

function withRpcTimeout<T>(promise: Promise<T>, rpcName: string, timeoutMs = TRANSFER_RPC_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Request timed out (${rpcName}). Please try again.`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

interface PeriodTransferModalProps {
  teacherId: string;
  pin: string;
  schoolId?: string;
  schoolTimezone?: string;
  workingDays?: string;
  vacationStart?: string | null;
  vacationEnd?: string | null;
  vacationMessage?: string | null;
  vacationAttendanceRequired?: boolean;
  onRequestsUpdated?: (
    incoming: IncomingTransferRequest[],
    outgoing: OutgoingTransferRequest[]
  ) => void;
  onSchoolMetaResolved?: (meta: {
    schoolName?: string;
    timezone?: string;
    workingDays?: string;
    clearWorkingDays?: boolean;
  }) => void;
  onTransferMutated?: () => void;
  onClose: () => void;
}

const DAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function addDaysToIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

function getIsoDayOfWeek(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
}

function getTransferStatusBadge(status: TransferRequestStatus): {
  label: string;
  chipClass: string;
  dotClass: string;
  Icon: typeof Clock3;
} {
  switch (status) {
    case 'accepted':
      return {
        label: 'Accepted',
        chipClass:
          'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70',
        dotClass: 'bg-emerald-500',
        Icon: CheckCircle2,
      };
    case 'declined':
      return {
        label: 'Declined',
        chipClass:
          'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70',
        dotClass: 'bg-rose-500',
        Icon: XCircle,
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        chipClass:
          'bg-neutral-100 text-neutral-700 border-neutral-300 dark:bg-neutral-900 dark:text-neutral-300 dark:border-neutral-700',
        dotClass: 'bg-neutral-400',
        Icon: XCircle,
      };
    default:
      return {
        label: 'Pending',
        chipClass:
          'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70',
        dotClass: 'bg-amber-500',
        Icon: Clock3,
      };
  }
}

export const PeriodTransferModal: React.FC<PeriodTransferModalProps> = ({
  teacherId,
  pin,
  schoolId = '',
  schoolTimezone = 'UTC',
  workingDays,
  vacationStart,
  vacationEnd,
  vacationMessage,
  vacationAttendanceRequired,
  onRequestsUpdated,
  onSchoolMetaResolved,
  onTransferMutated,
  onClose,
}) => {
  const [liveTimezone, setLiveTimezone] = useState<string>(schoolTimezone);
  const [liveWorkingDays, setLiveWorkingDays] = useState<string | undefined>(() =>
    formatWorkingDaysLabel(workingDays)
  );
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    getTodayDateString(schoolTimezone)
  );
  const [periods, setPeriods] = useState<TransferPeriodItem[]>([]);
  const [assignedTodayPeriods, setAssignedTodayPeriods] = useState<DefaultPeriodItem[]>([]);
  const [nextDayPeriods, setNextDayPeriods] = useState<DefaultPeriodItem[]>([]);
  const [nextWorkingDate, setNextWorkingDate] = useState<string>('');
  const [teachers, setTeachers] = useState<TransferTeacherOption[]>([]);
  const [incoming, setIncoming] = useState<IncomingTransferRequest[]>([]);
  const [outgoing, setOutgoing] = useState<OutgoingTransferRequest[]>([]);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [periodsError, setPeriodsError] = useState<string | null>(null);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [teachersError, setTeachersError] = useState<string | null>(null);

  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Transfer picker modal state
  const [transferPeriod, setTransferPeriod] = useState<TransferPeriodItem | null>(null);
  const [selectedAssignedPeriod, setSelectedAssignedPeriod] = useState<DefaultPeriodItem | null>(null);
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('');
  const [sendingRequest, setSendingRequest] = useState<boolean>(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  // Incoming confirm modal state
  const [confirmDecision, setConfirmDecision] = useState<{
    request: IncomingTransferRequest;
    accept: boolean;
  } | null>(null);
  const [savingDecision, setSavingDecision] = useState<boolean>(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  // Outgoing cancel state
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Keep latest callback in a ref so inline callbacks from parent never trigger an infinite load loop
  const onRequestsUpdatedRef = useRef(onRequestsUpdated);
  const onSchoolMetaResolvedRef = useRef(onSchoolMetaResolved);
  const onTransferMutatedRef = useRef(onTransferMutated);
  useEffect(() => {
    onRequestsUpdatedRef.current = onRequestsUpdated;
  }, [onRequestsUpdated]);
  useEffect(() => {
    onSchoolMetaResolvedRef.current = onSchoolMetaResolved;
  }, [onSchoolMetaResolved]);
  useEffect(() => {
    onTransferMutatedRef.current = onTransferMutated;
  }, [onTransferMutated]);

  const mountedRef = useRef<boolean>(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadAll = useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setPeriodsError(null);
      setRequestsError(null);
      setTeachersError(null);

      try {
        const storedPhone = getStoredSession()?.whatsappNumber || '';
        const [
          profileSettled,
          schoolSettled,
          periodsSettled,
          teachersSettled,
          requestsSettled,
          defaultTtSettled,
        ] = await Promise.allSettled([
          withRpcTimeout(
            fetchFreshTeacherProfile(
              { teacherId, phone: storedPhone, pin, schoolId },
              { force: true }
            ),
            'fetch_teacher_profile'
          ),
          schoolId
            ? withRpcTimeout(getSchoolDetails(schoolId, { force: true }), 'get_school_details')
            : Promise.resolve(null),
          withRpcTimeout(
            getMyPeriodsForTransfer(teacherId, pin),
            'get_my_periods_for_transfer'
          ),
          withRpcTimeout(
            getTeachersForTransfer(teacherId, pin),
            'get_teachers_for_transfer'
          ),
          withRpcTimeout(
            getMyTransferRequests(teacherId, pin),
            'get_my_transfer_requests'
          ),
          withRpcTimeout(
            getTeacherDefaultTimetable({
              schoolId,
              teacherId,
              timezone: schoolTimezone,
            }),
            'get_my_default_timetable'
          ),
        ]);

        if (!mountedRef.current) return;

        const freshProfile = profileSettled.status === 'fulfilled' ? profileSettled.value : null;
        const freshSchool = schoolSettled.status === 'fulfilled' ? schoolSettled.value : null;
        const resolvedTz =
          (freshSchool?.timezoneFromServer && freshSchool.school?.timezone) ||
          freshProfile?.schoolTimezone ||
          getSavedSchoolTimezone(schoolId) ||
          schoolTimezone ||
          'UTC';
        const resolvedWorkingDays = freshProfile?.workingDays
          ? formatWorkingDaysLabel(freshProfile.workingDays)
          : freshProfile?.ok && freshProfile?.hasWorkingDaysField
            ? undefined
            : formatWorkingDaysLabel(workingDays);
        const shouldClearWorkingDays = Boolean(
          freshProfile?.ok && freshProfile?.hasWorkingDaysField && !freshProfile.workingDays
        );

        setLiveTimezone(resolvedTz);
        setLiveWorkingDays(resolvedWorkingDays || '');
        if (resolvedWorkingDays || shouldClearWorkingDays || freshProfile?.schoolName || resolvedTz) {
          onSchoolMetaResolvedRef.current?.({
            ...(freshProfile?.schoolName ? { schoolName: freshProfile.schoolName } : {}),
            ...(resolvedTz ? { timezone: resolvedTz } : {}),
            ...(resolvedWorkingDays ? { workingDays: resolvedWorkingDays } : {}),
            ...(shouldClearWorkingDays ? { clearWorkingDays: true } : {}),
          });
        }

        const todayStr = getTodayDateString(resolvedTz);
        const activeTargetDate = selectedDate || todayStr;
        const nowHHMM = getCurrentSchoolTime(resolvedTz).timeString;

        const workingSet = parseWorkingDayIndexes(resolvedWorkingDays);
        const vacS = vacationStart ? String(vacationStart).slice(0, 10) : '';
        const vacE = vacationEnd ? String(vacationEnd).slice(0, 10) : '';
        let candidateNextWorkingDate = '';
        for (let offset = 1; offset <= 14; offset++) {
          const d = addDaysToIso(todayStr, offset);
          const dow = getIsoDayOfWeek(d);
          const inVac = Boolean(vacS && vacE && d >= vacS && d <= vacE);
          if ((!workingSet || workingSet.has(dow)) && !inVac) {
            candidateNextWorkingDate = d;
            break;
          }
        }
        setNextWorkingDate(candidateNextWorkingDate);

        const allRpcPeriods =
          periodsSettled.status === 'fulfilled' && periodsSettled.value.ok
            ? periodsSettled.value.periods
            : null;
        const rpcForTargetDate = allRpcPeriods
          ? allRpcPeriods.filter((p) => !p.date || p.date === activeTargetDate)
          : null;

        if (rpcForTargetDate && rpcForTargetDate.length > 0) {
          setPeriods(rpcForTargetDate);
          setAssignedTodayPeriods([]);
          setNextDayPeriods([]);
        } else {
          const uuidRegex =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          const isTodayTarget = activeTargetDate === todayStr;

          const [targetTtRes, targetDefRes, nextWorkingDefRes] = await Promise.all([
            getTeacherTodayTimetable({
              schoolId,
              teacherId,
              timezone: resolvedTz,
              date: activeTargetDate,
            }).catch(() => ({ periods: [] as any[], todayDate: activeTargetDate, dayName: '' })),
            activeTargetDate === todayStr &&
            resolvedTz === schoolTimezone &&
            defaultTtSettled.status === 'fulfilled' &&
            !defaultTtSettled.value.error
              ? Promise.resolve(defaultTtSettled.value)
              : getTeacherDefaultTimetable({
                  schoolId,
                  teacherId,
                  timezone: resolvedTz,
                  workingDays: resolvedWorkingDays,
                  date: activeTargetDate,
                }).catch(() => ({
                  periods: [] as DefaultPeriodItem[],
                  dayName: '',
                  todayDate: activeTargetDate,
                  error: undefined,
                })),
            candidateNextWorkingDate && candidateNextWorkingDate !== activeTargetDate
              ? getTeacherDefaultTimetable({
                  schoolId,
                  teacherId,
                  timezone: resolvedTz,
                  workingDays: resolvedWorkingDays,
                  date: candidateNextWorkingDate,
                }).catch(() => ({
                  periods: [] as DefaultPeriodItem[],
                  dayName: '',
                  todayDate: candidateNextWorkingDate,
                  error: undefined,
                }))
              : Promise.resolve(null),
          ]);
          if (!mountedRef.current) return;

          const remainingTargetDaily = targetTtRes.periods.filter(
            (p) =>
              !p.isCovered &&
              (!isTodayTarget || isPeriodRemainingAtTime(p.startTime, p.endTime, nowHHMM))
          );
          const mappedTransferable = remainingTargetDaily
            .filter((p) => uuidRegex.test(String(p.id || '')))
            .map((p) => ({
              daily_timetable_id: p.id,
              date: activeTargetDate,
              class_name: p.className,
              period_no: p.periodNumber,
              subject_name: p.subjectName,
            }));

          if (mappedTransferable.length > 0) {
            setPeriods(mappedTransferable);
            setAssignedTodayPeriods([]);
          } else {
            const defPeriods: DefaultPeriodItem[] =
              targetDefRes && !targetDefRes.error ? targetDefRes.periods : [];
            const usableDefPeriods = isTodayTarget
              ? defPeriods.filter((dp) => isPeriodRemainingAtTime(dp.startTime, dp.endTime, nowHHMM))
              : defPeriods;
            setPeriods(allRpcPeriods && allRpcPeriods.length > 0 && isTodayTarget ? allRpcPeriods : []);
            setAssignedTodayPeriods(usableDefPeriods);
          }

          if (
            nextWorkingDefRes &&
            !nextWorkingDefRes.error &&
            nextWorkingDefRes.periods.length > 0
          ) {
            setNextDayPeriods(nextWorkingDefRes.periods);
          } else {
            setNextDayPeriods([]);
          }

          if (periodsSettled.status === 'fulfilled' && !periodsSettled.value.ok) {
            setPeriodsError(
              periodsSettled.value.error ||
                'Could not load your periods (get_my_periods_for_transfer). Please try again.'
            );
          } else if (periodsSettled.status === 'rejected') {
            setPeriodsError(
              periodsSettled.reason?.message ||
                'Could not load your periods (get_my_periods_for_transfer). Please try again.'
            );
          }
        }

        if (teachersSettled.status === 'fulfilled') {
          if (teachersSettled.value.ok) {
            setTeachers(teachersSettled.value.teachers);
          } else {
            setTeachers([]);
            setTeachersError(
              teachersSettled.value.error ||
                'Could not load teachers (get_teachers_for_transfer). Please try again.'
            );
          }
        } else {
          setTeachers([]);
          setTeachersError(
            teachersSettled.reason?.message ||
              'Could not load teachers (get_teachers_for_transfer). Please try again.'
          );
        }

        if (requestsSettled.status === 'fulfilled') {
          if (requestsSettled.value.ok) {
            setIncoming(requestsSettled.value.incoming);
            setOutgoing(requestsSettled.value.outgoing);
            onRequestsUpdatedRef.current?.(
              requestsSettled.value.incoming,
              requestsSettled.value.outgoing
            );
          } else {
            setIncoming([]);
            setOutgoing([]);
            setRequestsError(
              requestsSettled.value.error ||
                'Could not load transfer requests (get_my_transfer_requests). Please try again.'
            );
          }
        } else {
          setIncoming([]);
          setOutgoing([]);
          setRequestsError(
            requestsSettled.reason?.message ||
              'Could not load transfer requests (get_my_transfer_requests). Please try again.'
          );
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [teacherId, pin, schoolId, schoolTimezone, workingDays, vacationStart, vacationEnd, selectedDate]
  );

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const reloadRequestsAndPeriods = useCallback(async () => {
    const [periodsSettled, requestsSettled] = await Promise.allSettled([
      withRpcTimeout(
        getMyPeriodsForTransfer(teacherId, pin),
        'get_my_periods_for_transfer'
      ),
      withRpcTimeout(
        getMyTransferRequests(teacherId, pin),
        'get_my_transfer_requests'
      ),
    ]);
    if (!mountedRef.current) return;
    if (periodsSettled.status === 'fulfilled' && periodsSettled.value.ok) {
      setPeriods(periodsSettled.value.periods);
      setPeriodsError(null);
    }
    if (requestsSettled.status === 'fulfilled' && requestsSettled.value.ok) {
      setIncoming(requestsSettled.value.incoming);
      setOutgoing(requestsSettled.value.outgoing);
      setRequestsError(null);
      onRequestsUpdatedRef.current?.(
        requestsSettled.value.incoming,
        requestsSettled.value.outgoing
      );
    }
  }, [teacherId, pin]);

  const openTransferPicker = (period: TransferPeriodItem) => {
    setNotice(null);
    setTransferError(null);
    setSelectedTeacherId('');
    setTransferPeriod(period);
  };

  const handleSendTransfer = async () => {
    if (!transferPeriod || !selectedTeacherId || sendingRequest) return;
    setSendingRequest(true);
    setTransferError(null);
    try {
      let targetDailyId = transferPeriod.daily_timetable_id;
      if (targetDailyId.startsWith('weekly:')) {
        const uuidRegex =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const [freshRpc, freshTt] = await Promise.allSettled([
          withRpcTimeout(getMyPeriodsForTransfer(teacherId, pin), 'get_my_periods_for_transfer'),
          withRpcTimeout(
            getTeacherTodayTimetable({
              schoolId,
              teacherId,
              timezone: liveTimezone,
              date: transferPeriod.date,
            }),
            'get_my_timetable'
          ),
        ]);
        let resolvedUuid = '';
        if (freshRpc.status === 'fulfilled' && freshRpc.value.ok) {
          const hit = freshRpc.value.periods.find(
            (p) =>
              p.date === transferPeriod.date &&
              p.period_no === transferPeriod.period_no &&
              uuidRegex.test(p.daily_timetable_id)
          );
          if (hit) resolvedUuid = hit.daily_timetable_id;
        }
        if (!resolvedUuid && freshTt.status === 'fulfilled') {
          const ttHit = freshTt.value.periods.find(
            (p) => p.periodNumber === transferPeriod.period_no && uuidRegex.test(String(p.id || ''))
          );
          if (ttHit) resolvedUuid = ttHit.id;
        }
        if (!resolvedUuid) {
          if (mountedRef.current) {
            setTransferError(
              `No daily_timetable_id UUID exists yet for ${formatVacationDate(transferPeriod.date, liveTimezone)} Period ${transferPeriod.period_no}. Because request_period_transfer requires a daily_timetable row UUID, generate daily_timetable rows for ${transferPeriod.date} on the server first.`
            );
          }
          return;
        }
        targetDailyId = resolvedUuid;
      }

      const res = await withRpcTimeout(
        requestPeriodTransfer(teacherId, pin, targetDailyId, selectedTeacherId),
        'request_period_transfer'
      );
      if (!mountedRef.current) return;
      if (res.ok) {
        setTransferPeriod(null);
        setSelectedTeacherId('');
        setNotice({ type: 'success', text: 'Transfer request sent.' });
        onTransferMutatedRef.current?.();
        void reloadRequestsAndPeriods();
      } else {
        setTransferError(
          res.error || 'Could not send your transfer request (request_period_transfer). Please try again.'
        );
      }
    } catch (err: any) {
      if (mountedRef.current) {
        setTransferError(
          err?.message || 'Could not send your transfer request (request_period_transfer). Please try again.'
        );
      }
    } finally {
      if (mountedRef.current) {
        setSendingRequest(false);
      }
    }
  };

  const handleConfirmDecision = async () => {
    if (!confirmDecision || savingDecision) return;
    const { request, accept } = confirmDecision;
    setSavingDecision(true);
    setDecisionError(null);
    try {
      const res = await withRpcTimeout(
        decidePeriodTransfer(teacherId, pin, request.id, accept),
        'decide_period_transfer'
      );
      if (!mountedRef.current) return;
      if (res.ok) {
        const nextIncoming = incoming.map((item) =>
          item.id === request.id
            ? { ...item, status: (accept ? 'accepted' : 'declined') as TransferRequestStatus }
            : item
        );
        setIncoming(nextIncoming);
        onRequestsUpdatedRef.current?.(nextIncoming, outgoing);
        setConfirmDecision(null);
        setNotice({
          type: 'success',
          text: accept ? 'Transfer request accepted.' : 'Transfer request declined.',
        });
        onTransferMutatedRef.current?.();
        void reloadRequestsAndPeriods();
      } else {
        setDecisionError(
          res.error || 'Could not save your decision (decide_period_transfer). Please try again.'
        );
      }
    } catch (err: any) {
      if (mountedRef.current) {
        setDecisionError(
          err?.message || 'Could not save your decision (decide_period_transfer). Please try again.'
        );
      }
    } finally {
      if (mountedRef.current) {
        setSavingDecision(false);
      }
    }
  };

  const handleCancelRequest = async (request: OutgoingTransferRequest) => {
    if (cancellingId) return;
    setNotice(null);
    setCancellingId(request.id);
    try {
      const res = await withRpcTimeout(
        cancelPeriodTransfer(teacherId, pin, request.id),
        'cancel_period_transfer'
      );
      if (!mountedRef.current) return;
      if (res.ok) {
        const nextOutgoing = outgoing.filter((item) => item.id !== request.id);
        setOutgoing(nextOutgoing);
        onRequestsUpdatedRef.current?.(incoming, nextOutgoing);
        setNotice({ type: 'success', text: 'Transfer request cancelled.' });
        onTransferMutatedRef.current?.();
        void reloadRequestsAndPeriods();
      } else {
        setNotice({
          type: 'error',
          text: res.error || 'Could not cancel request (cancel_period_transfer). Please try again.',
        });
      }
    } catch (err: any) {
      if (mountedRef.current) {
        setNotice({
          type: 'error',
          text: err?.message || 'Could not cancel request (cancel_period_transfer). Please try again.',
        });
      }
    } finally {
      if (mountedRef.current) {
        setCancellingId(null);
      }
    }
  };

  const pendingIncoming = incoming.filter((item) => item.status === 'pending');

  const formatPeriodLine = (date: string, periodNo: number) => {
    const dateLabel = date ? formatVacationDate(date, liveTimezone) : '';
    const periodLabel = periodNo > 0 ? `Period ${periodNo}` : '';
    return [dateLabel, periodLabel].filter(Boolean).join(' · ');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-[420px] h-full sm:h-[840px] bg-white dark:bg-[#0A0A0A] sm:rounded-3xl border border-[#FFFFFF] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-4 py-3 bg-[#1D0410] dark:bg-[#111111] text-white border-b border-neutral-800/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="w-11 h-11 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center shrink-0 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-base font-bold leading-tight truncate">
              Period Transfer
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadAll(true)}
              disabled={loading || refreshing}
              aria-label="Refresh"
              className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <ArrowLeftRight className="w-5 h-5 text-[#C9A227] shrink-0" />
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-6 bg-white dark:bg-[#0A0A0A]">
          {notice && (
            <div
              className={`p-3 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
                notice.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300'
                  : 'bg-white dark:bg-[#1A1A1A] border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200'
              }`}
            >
              {notice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              )}
              <span>{notice.text}</span>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <RefreshCw className="w-6 h-6 text-[#1D0410] dark:text-white animate-spin mb-2.5" />
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Loading period transfers...
              </p>
            </div>
          ) : (
            <>
              {/* Section 1: My Periods */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 px-1">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                    My Periods
                  </h3>
                  <div className="flex items-center gap-1.5">
                    {nextWorkingDate && selectedDate !== nextWorkingDate && (
                      <button
                        type="button"
                        onClick={() => setSelectedDate(nextWorkingDate)}
                        className="px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold text-[#1D0410] dark:text-[#C9A227] whitespace-nowrap"
                      >
                        {formatVacationDate(nextWorkingDate, liveTimezone)}
                      </button>
                    )}
                    <input
                      type="date"
                      aria-label="Transfer period date"
                      value={selectedDate || getTodayDateString(liveTimezone)}
                      onChange={(e) => {
                        if (e.target.value) setSelectedDate(e.target.value);
                      }}
                      className="text-[11px] font-medium px-2 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white"
                    />
                  </div>
                </div>

                {periodsError && periods.length === 0 && assignedTodayPeriods.length === 0 && nextDayPeriods.length === 0 ? (
                  <div className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <span>{periodsError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadAll(true)}
                      className="min-h-[36px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                ) : periods.length === 0 && assignedTodayPeriods.length > 0 ? (
                  <div className="space-y-2.5">
                    {periodsError && (
                      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-[11px] font-medium text-amber-800 dark:text-amber-300 flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{periodsError}</span>
                      </div>
                    )}
                    {assignedTodayPeriods.map((ap) => {
                      const targetDt = selectedDate || getTodayDateString(liveTimezone);
                      return (
                        <div
                          key={`assigned-${targetDt}-${ap.id}-${ap.periodNumber}`}
                          className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <h4 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug truncate">
                              {ap.subjectName || 'Period'}
                            </h4>
                            {ap.className && (
                              <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300 mt-0.5 truncate">
                                {ap.className}
                              </p>
                            )}
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                              {formatPeriodLine(targetDt, ap.periodNumber)} · {ap.startTime}–{ap.endTime}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              openTransferPicker({
                                daily_timetable_id: `weekly:${targetDt}:${ap.periodNumber}`,
                                date: targetDt,
                                class_name: ap.className,
                                period_no: ap.periodNumber,
                                subject_name: ap.subjectName,
                              })
                            }
                            className="min-h-[44px] px-3.5 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 transition-all active:scale-[0.98]"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                            <span>Transfer</span>
                          </button>
                        </div>
                      );
                    })}
                    <div className="flex items-center justify-between gap-2 px-1">
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                        Loaded from weekly <span className="font-mono">period_timetable</span> (daily rows not generated yet for {formatVacationDate(selectedDate || getTodayDateString(liveTimezone), liveTimezone)}).
                      </p>
                      <button
                        type="button"
                        onClick={() => void loadAll(true)}
                        disabled={refreshing}
                        className="min-h-[34px] px-3 rounded-xl bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-700 text-[11px] font-semibold text-[#1D0410] dark:text-white shrink-0 disabled:opacity-50"
                      >
                        {refreshing ? 'Checking...' : 'Retry'}
                      </button>
                    </div>
                  </div>
                ) : periods.length === 0 ? (() => {
                  const workingSet = parseWorkingDayIndexes(liveWorkingDays);
                  const todayStr = selectedDate || getTodayDateString(liveTimezone);
                  const todayDow = getIsoDayOfWeek(todayStr);
                  const isWorkingToday = workingSet ? workingSet.has(todayDow) : true;
                  const vacS = vacationStart ? String(vacationStart).slice(0, 10) : '';
                  const vacE = vacationEnd ? String(vacationEnd).slice(0, 10) : '';
                  const isVacationToday = Boolean(
                    vacS && vacE && todayStr >= vacS && todayStr <= vacE
                  );
                  const reasonText = isVacationToday
                    ? vacationAttendanceRequired
                      ? vacationMessage || 'Selected day is a special school event day with no regular timetable periods.'
                      : vacationMessage || 'School is on vacation on this day, so there are no periods to transfer.'
                    : workingSet && !isWorkingToday && liveWorkingDays
                      ? `${formatVacationDate(todayStr, liveTimezone)} (${DAY_NAMES_SHORT[todayDow]}) is not one of your working days (${liveWorkingDays}).`
                      : `No transferable periods scheduled for ${formatVacationDate(todayStr, liveTimezone)}.`;

                  return (
                    <div className="space-y-3">
                      <div className="py-5 px-4 text-center rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 space-y-1.5">
                        <p className="text-xs font-bold text-[#1D0410] dark:text-white">
                          No periods available on {formatVacationDate(todayStr, liveTimezone)}
                        </p>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                          {reasonText}
                        </p>
                      </div>

                      {nextDayPeriods.length > 0 && (
                        <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 space-y-2">
                          <div className="space-y-0.5">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-[#C9A227]">
                              Next Working Day Schedule
                              {nextWorkingDate ? ` · ${formatFriendlyDate(nextWorkingDate, liveTimezone)}` : ''}
                            </p>
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                              Scheduled from weekly <span className="font-mono">period_timetable</span>.
                            </p>
                          </div>
                          <div className="space-y-1.5">
                            {nextDayPeriods.map((np) => (
                              <div
                                key={`next-${np.id}`}
                                className="px-3 py-2.5 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-[#1D0410] dark:text-white truncate">
                                    P{np.periodNumber} · {np.subjectName}
                                  </p>
                                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                                    {np.className} · {np.startTime}–{np.endTime}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openTransferPicker({
                                      daily_timetable_id: `weekly:${nextWorkingDate}:${np.periodNumber}`,
                                      date: nextWorkingDate,
                                      class_name: np.className,
                                      period_no: np.periodNumber,
                                      subject_name: np.subjectName,
                                    })
                                  }
                                  className="min-h-[36px] px-3 rounded-lg bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-[11px] font-semibold flex items-center gap-1 shrink-0"
                                >
                                  <ArrowLeftRight className="w-3 h-3 shrink-0" />
                                  <span>Transfer</span>
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })() : (
                  <div className="space-y-2.5">
                    {periods.map((period) => (
                      <div
                        key={period.daily_timetable_id}
                        className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug truncate">
                            {period.subject_name || 'Period'}
                          </h4>
                          {period.class_name && (
                            <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300 mt-0.5 truncate">
                              {period.class_name}
                            </p>
                          )}
                          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                            {formatPeriodLine(period.date, period.period_no)}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => openTransferPicker(period)}
                          className="min-h-[44px] px-3.5 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 transition-all active:scale-[0.98]"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                          <span>Transfer</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Section 2: Requests for Me */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 px-1">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                    Requests for Me
                  </h3>
                  {pendingIncoming.length > 0 && (
                    <span className="text-[11px] font-bold text-[#C9A227]">
                      {pendingIncoming.length} pending
                    </span>
                  )}
                </div>

                {requestsError ? (
                  <div className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <span>{requestsError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadAll(true)}
                      className="min-h-[36px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                ) : pendingIncoming.length === 0 ? (
                  <div className="py-6 px-4 text-center rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800">
                    <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                      No pending transfer requests for you.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {pendingIncoming.map((req) => (
                      <div
                        key={req.id}
                        className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-3"
                      >
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                            From {req.from_name}
                          </h4>
                          <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300 mt-0.5">
                            {[req.subject_name, req.class_name].filter(Boolean).join(' · ')}
                          </p>
                          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                            {formatPeriodLine(req.date, req.period_no)}
                          </p>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionError(null);
                              setConfirmDecision({ request: req, accept: false });
                            }}
                            className="min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#0A0A0A] hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-neutral-300 dark:border-neutral-700 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <X className="w-4 h-4 shrink-0" />
                            <span>Decline</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionError(null);
                              setConfirmDecision({ request: req, accept: true });
                            }}
                            className="min-h-[44px] px-3 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm transition-colors"
                          >
                            <Check className="w-4 h-4 shrink-0" />
                            <span>Accept</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Section 3: My Requests */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
                  My Requests
                </h3>

                {requestsError ? (
                  <div className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <span>{requestsError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadAll(true)}
                      className="min-h-[36px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                ) : outgoing.length === 0 ? (
                  <div className="py-6 px-4 text-center rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800">
                    <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                      You have not sent any transfer requests yet.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {outgoing.map((req) => {
                      const badge = getTransferStatusBadge(req.status);
                      const isCancelling = cancellingId === req.id;
                      return (
                        <div
                          key={req.id}
                          className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h4 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                                To {req.to_name}
                              </h4>
                              <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300 mt-0.5">
                                {[req.subject_name, req.class_name].filter(Boolean).join(' · ')}
                              </p>
                              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                                {formatPeriodLine(req.date, req.period_no)}
                              </p>
                            </div>

                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 ${badge.chipClass}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${badge.dotClass}`} />
                              {badge.label}
                            </span>
                          </div>

                          {req.status === 'pending' && (
                            <button
                              type="button"
                              disabled={Boolean(cancellingId)}
                              onClick={() => void handleCancelRequest(req)}
                              className="w-full min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#0A0A0A] hover:bg-neutral-100 dark:hover:bg-[#262626] border border-neutral-300 dark:border-neutral-700 text-[#1D0410] dark:text-white text-xs font-semibold flex items-center justify-center transition-colors disabled:opacity-50"
                            >
                              {isCancelling ? 'Cancelling...' : 'Cancel'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Choose Teacher Sheet */}
      {transferPeriod && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] max-h-[85vh] flex flex-col">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto mb-3 sm:hidden shrink-0" />

            <div className="flex items-start justify-between gap-3 mb-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                  Choose a teacher
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  {[
                    transferPeriod.subject_name,
                    transferPeriod.class_name,
                    formatPeriodLine(transferPeriod.date, transferPeriod.period_no),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                disabled={sendingRequest}
                onClick={() => {
                  if (sendingRequest) return;
                  setTransferPeriod(null);
                  setTransferError(null);
                }}
                aria-label="Close"
                className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-600 dark:text-neutral-300 flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
              {teachersError ? (
                <div className="p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{teachersError}</span>
                </div>
              ) : teachers.length === 0 ? (
                <p className="text-xs text-neutral-500 dark:text-neutral-400 py-6 text-center">
                  No other teachers are available.
                </p>
              ) : (
                teachers.map((teacher) => {
                  const isSelected = selectedTeacherId === teacher.id;
                  return (
                    <button
                      key={teacher.id}
                      type="button"
                      onClick={() => {
                        setSelectedTeacherId(teacher.id);
                        setTransferError(null);
                      }}
                      className={`w-full min-h-[48px] px-4 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                        isSelected
                          ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border-[#FFFFFF] shadow-sm'
                          : 'bg-neutral-50 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white border-neutral-200 dark:border-neutral-800'
                      }`}
                    >
                      <span className="text-sm font-semibold truncate">{teacher.name}</span>
                      {isSelected && <UserCheck className="w-4 h-4 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>

            {transferError && (
              <div className="mt-3 p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-800 dark:text-neutral-200 flex items-start gap-2 shrink-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{transferError}</span>
              </div>
            )}

            <div className="flex gap-2 pt-4 mt-3 border-t border-neutral-200 dark:border-neutral-800 shrink-0">
              <button
                type="button"
                disabled={sendingRequest}
                onClick={() => {
                  if (sendingRequest) return;
                  setTransferPeriod(null);
                  setTransferError(null);
                }}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!selectedTeacherId || sendingRequest}
                onClick={() => void handleSendTransfer()}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                <span>{sendingRequest ? 'Sending...' : 'Send request'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App Accept / Decline Confirmation Modal */}
      {confirmDecision && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl border border-[#FFFFFF] space-y-4">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto sm:hidden" />

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                {confirmDecision.accept ? 'Accept period transfer?' : 'Decline period transfer?'}
              </h3>
              <p className="text-sm text-neutral-700 dark:text-neutral-200 leading-relaxed">
                {confirmDecision.accept ? 'Accept' : 'Decline'}{' '}
                <strong>{confirmDecision.request.subject_name || 'this period'}</strong>
                {confirmDecision.request.class_name
                  ? ` (${confirmDecision.request.class_name})`
                  : ''}{' '}
                from <strong>{confirmDecision.request.from_name}</strong> on{' '}
                {formatPeriodLine(
                  confirmDecision.request.date,
                  confirmDecision.request.period_no
                )}
                ?
              </p>
            </div>

            {decisionError && (
              <div className="p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{decisionError}</span>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={savingDecision}
                onClick={() => {
                  if (savingDecision) return;
                  setConfirmDecision(null);
                  setDecisionError(null);
                }}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingDecision}
                onClick={() => void handleConfirmDecision()}
                className={`flex-1 min-h-[44px] h-11 rounded-xl text-white text-xs font-semibold disabled:opacity-50 ${
                  confirmDecision.accept
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {savingDecision
                  ? 'Saving...'
                  : confirmDecision.accept
                    ? 'Accept'
                    : 'Decline'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Diagnostic sheet for weekly-only period awaiting daily_timetable sync */}
      {selectedAssignedPeriod && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-4">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#1D0410] dark:text-white leading-snug">
                  {selectedAssignedPeriod.subjectName || 'Period'}
                  {selectedAssignedPeriod.className ? ` · ${selectedAssignedPeriod.className}` : ''}
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  {formatPeriodLine(getTodayDateString(liveTimezone), selectedAssignedPeriod.periodNumber)} · {selectedAssignedPeriod.startTime}–{selectedAssignedPeriod.endTime}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAssignedPeriod(null)}
                aria-label="Close"
                className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-600 dark:text-neutral-300 flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-[#0A0A0A] border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-300 leading-relaxed flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Awaiting server daily timetable row</p>
                <p>
                  This period is assigned on your weekly <span className="font-mono">period_timetable</span> for today, but <span className="font-mono">get_my_periods_for_transfer</span> returned no <span className="font-mono">daily_timetable_id</span> UUID row. Because <span className="font-mono">request_period_transfer</span> requires that UUID on the server, the principal must generate today&apos;s <span className="font-mono">daily_timetable</span> (including Saturday / ISO day 6).
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setSelectedAssignedPeriod(null)}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold"
              >
                Close
              </button>
              <button
                type="button"
                disabled={refreshing}
                onClick={() => {
                  setSelectedAssignedPeriod(null);
                  void loadAll(true);
                }}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>Re-check server</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
