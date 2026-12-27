import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock3,
  Lock,
  RefreshCw,
  AlertCircle,
  Check,
  CalendarClock,
  CalendarDays,
  X,
  Sun,
  Megaphone,
  ClipboardEdit,
  ChevronRight,
  ArrowLeftRight,
} from 'lucide-react';
import {
  TeacherSession,
  AttendanceRecord,
  AttendanceStatus,
  SchoolSettings,
  AnnouncementItem,
  ClassLeaveApplication,
  ClassLeaveApplicationsResult,
  ClassRemarksResult,
  ClassRemarkStudent,
  DEFAULT_SCHOOL_FUNCTIONS,
  IncomingTransferRequest,
  OutgoingTransferRequest,
  SchoolFunctions,
} from '../../types';
import { getTodayAttendance, submitTodayAttendance } from '../../services/attendanceService';
import {
  getSavedSchoolTimezone,
  getSchoolDetails,
  invalidateSchoolCache,
  isGenericSchoolName,
} from '../../services/schoolService';
import {
  getMyAnnouncements,
  getMyClassRemarks,
  getClassLeaveApplications,
  getMyTransferRequests,
} from '../../services/teacherService';
import { fetchFreshTeacherProfile, getStoredSession } from '../../services/authService';
import { StudentReportsModal } from './StudentReportsModal';
import { ClassLeaveApplicationsModal } from './ClassLeaveApplicationsModal';
import { PeriodTransferModal } from '../timetable/PeriodTransferModal';
import {
  getMyHalfLeave,
  getRemainingPeriodsForHalfLeave,
  applyMyHalfLeave,
  cancelMyHalfLeave,
  HalfLeaveInfo,
  HalfLeavePeriodItem,
  ApplyHalfLeaveResultCode,
} from '../../services/halfLeaveService';
import { CONNECTION_ERROR_MESSAGE, isConnectionError } from '../../lib/supabase';
import {
  isCutoffPassed,
  formatFriendlyDate,
  formatVacationDate,
  formatAnnouncementDate,
  isAnnouncementFromToday,
  getCurrentSchoolTime,
  getDayOfWeekInTimezone,
  getTodayDateString,
} from '../../utils/dateUtils';
import {
  formatWorkingDaysLabel,
  isWorkingDayOnDate,
  parseWorkingDayIndexes,
} from '../../utils/workingDays';

const TODAY_RPC_TIMEOUT_MS = 10000;

function withTimeout<T>(promise: Promise<T>, rpcName: string, timeoutMs = TODAY_RPC_TIMEOUT_MS): Promise<T> {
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

interface TodayAttendanceScreenProps {
  session: TeacherSession;
  schoolFunctions?: SchoolFunctions;
  isHeadDetected?: boolean;
  onOpenHeadTab?: () => void;
  onAnnouncementsLoaded?: (items: AnnouncementItem[]) => void;
  onLeaveApplicationsLoaded?: (isHead: boolean, apps: ClassLeaveApplication[]) => void;
  onTransferRequestsLoaded?: (
    incoming: IncomingTransferRequest[],
    outgoing: OutgoingTransferRequest[]
  ) => void;
  onTransferMutated?: () => void;
  onSchoolMetaResolved?: (meta: {
    schoolName?: string;
    timezone?: string;
    workingDays?: string;
    clearWorkingDays?: boolean;
  }) => void;
}

export const TodayAttendanceScreen: React.FC<TodayAttendanceScreenProps> = ({
  session,
  schoolFunctions = DEFAULT_SCHOOL_FUNCTIONS,
  isHeadDetected = false,
  onOpenHeadTab,
  onAnnouncementsLoaded,
  onLeaveApplicationsLoaded,
  onTransferRequestsLoaded,
  onTransferMutated,
  onSchoolMetaResolved,
}) => {
  const [attendance, setAttendance] = useState<AttendanceRecord | null>(null);
  const [settings, setSettings] = useState<SchoolSettings>({
    school_id: session.schoolId,
    send_time: '07:00',
    reminder_minutes: 30,
    cutoff_time: '08:00',
    vacation_start: null,
    vacation_end: null,
    vacation_message: null,
    vacation_attendance_required: false,
  });
  const [liveTimezone, setLiveTimezone] = useState<string>(session.schoolTimezone || 'UTC');
  const [liveWorkingDays, setLiveWorkingDays] = useState<string | undefined>(() =>
    formatWorkingDaysLabel(session.workingDays)
  );
  const [usedTimetableFallback, setUsedTimetableFallback] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState<boolean>(false);
  const [settingsError, setSettingsError] = useState<boolean>(false);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [initialLoading, setInitialLoading] = useState(true);
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successToast, setSuccessToast] = useState<string | null>(null);

  const [halfLeave, setHalfLeave] = useState<HalfLeaveInfo | null>(null);
  const [halfLeaveNotice, setHalfLeaveNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showHalfLeavePanel, setShowHalfLeavePanel] = useState(false);
  const [panelLoading, setPanelLoading] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [panelInfo, setPanelInfo] = useState<HalfLeaveInfo | null>(null);
  const [panelPeriods, setPanelPeriods] = useState<HalfLeavePeriodItem[]>([]);
  const [applyingHalfLeave, setApplyingHalfLeave] = useState(false);
  const [applyResultMessage, setApplyResultMessage] = useState<string | null>(null);
  const [cancellingHalfLeave, setCancellingHalfLeave] = useState(false);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [remarksSummary, setRemarksSummary] = useState<ClassRemarksResult | null>(null);
  const [remarksLoading, setRemarksLoading] = useState<boolean>(false);
  const [remarksError, setRemarksError] = useState<string | null>(null);
  const [showStudentReports, setShowStudentReports] = useState(false);
  const [leaveSummary, setLeaveSummary] = useState<ClassLeaveApplicationsResult | null>(null);
  const [showLeaveApplications, setShowLeaveApplications] = useState(false);
  const [pendingTransferCount, setPendingTransferCount] = useState(0);
  const [showPeriodTransfer, setShowPeriodTransfer] = useState(false);

  const onAnnouncementsLoadedRef = useRef(onAnnouncementsLoaded);
  const onLeaveApplicationsLoadedRef = useRef(onLeaveApplicationsLoaded);
  const onTransferRequestsLoadedRef = useRef(onTransferRequestsLoaded);
  const onSchoolMetaResolvedRef = useRef(onSchoolMetaResolved);
  const liveTimezoneRef = useRef(liveTimezone);
  useEffect(() => {
    onAnnouncementsLoadedRef.current = onAnnouncementsLoaded;
  }, [onAnnouncementsLoaded]);
  useEffect(() => {
    onLeaveApplicationsLoadedRef.current = onLeaveApplicationsLoaded;
  }, [onLeaveApplicationsLoaded]);
  useEffect(() => {
    onTransferRequestsLoadedRef.current = onTransferRequestsLoaded;
  }, [onTransferRequestsLoaded]);
  useEffect(() => {
    onSchoolMetaResolvedRef.current = onSchoolMetaResolved;
  }, [onSchoolMetaResolved]);
  useEffect(() => {
    liveTimezoneRef.current = liveTimezone;
  }, [liveTimezone]);

  // Reset per-account states cleanly when switching accounts
  useEffect(() => {
    setAttendance(null);
    setHalfLeave(null);
    setHalfLeaveNotice(null);
    setShowHalfLeavePanel(false);
    setPanelInfo(null);
    setPanelPeriods([]);
    setPanelError(null);
    setApplyResultMessage(null);
    setAnnouncements([]);
    setRemarksSummary(null);
    setRemarksLoading(false);
    setRemarksError(null);
    setShowStudentReports(false);
    setLeaveSummary(null);
    setShowLeaveApplications(false);
    setPendingTransferCount(0);
    setShowPeriodTransfer(false);
    setLiveTimezone(session.schoolTimezone || 'UTC');
    setLiveWorkingDays(formatWorkingDaysLabel(session.workingDays));
    setUsedTimetableFallback(false);
    setSettingsLoaded(false);
    setSettingsError(false);
  }, [session.teacherId, session.schoolTimezone, session.workingDays]);

  // Load school settings (ALWAYS fresh from server), today's attendance, and half leave status
  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      // Always bypass cache for cutoff_time, timezone, and teacher profile
      invalidateSchoolCache(session.schoolId);
      const effectivePin = session.pin || getStoredSession()?.pin || '';
      const [schoolRes, profileRes] = await Promise.all([
        withTimeout(
          getSchoolDetails(session.schoolId, { force: true }),
          'get_school_details'
        ).catch(() => null),
        effectivePin
          ? withTimeout(
              fetchFreshTeacherProfile(
                {
                  teacherId: session.teacherId,
                  phone: session.whatsappNumber,
                  pin: effectivePin,
                  schoolId: session.schoolId,
                },
                { force: true }
              ),
              'fetch_teacher_profile'
            ).catch(() => null)
          : Promise.resolve(null),
      ]);

      const savedTz = getSavedSchoolTimezone(session.schoolId);
      const serverTz = schoolRes?.timezoneFromServer
        ? schoolRes.school?.timezone
        : profileRes?.schoolTimezone;
      const resolvedTz =
        serverTz && (serverTz.toUpperCase() !== 'UTC' || !savedTz || savedTz.toUpperCase() === 'UTC')
          ? serverTz
          : savedTz ||
            (schoolRes?.loadedFromServer && schoolRes.school?.timezone
              ? schoolRes.school.timezone
              : liveTimezoneRef.current || session.schoolTimezone || 'UTC');

      const freshWorkingDays = profileRes?.workingDays
        ? formatWorkingDaysLabel(profileRes.workingDays)
        : undefined;
      const shouldClearWorkingDays = Boolean(
        profileRes?.ok && profileRes?.hasWorkingDaysField && !freshWorkingDays
      );
      if (freshWorkingDays) {
        setLiveWorkingDays(freshWorkingDays);
      } else if (shouldClearWorkingDays) {
        setLiveWorkingDays(undefined);
      }

      if (schoolRes?.loadedFromServer && schoolRes.settings) {
        setSettings(schoolRes.settings);
        setLiveTimezone(resolvedTz);
        setSettingsLoaded(true);
        setSettingsError(false);
        const resolvedSchoolName =
          (schoolRes.school?.name && !isGenericSchoolName(schoolRes.school.name)
            ? schoolRes.school.name
            : undefined) || profileRes?.schoolName;
        onSchoolMetaResolvedRef.current?.({
          ...(resolvedSchoolName ? { schoolName: resolvedSchoolName } : {}),
          ...(resolvedTz ? { timezone: resolvedTz } : {}),
          ...(freshWorkingDays ? { workingDays: freshWorkingDays } : {}),
          ...(shouldClearWorkingDays ? { clearWorkingDays: true } : {}),
        });
      } else {
        if (savedTz && savedTz !== liveTimezoneRef.current) {
          setLiveTimezone(savedTz);
        }
        if (savedTz || freshWorkingDays || shouldClearWorkingDays || profileRes?.schoolName) {
          onSchoolMetaResolvedRef.current?.({
            ...(profileRes?.schoolName ? { schoolName: profileRes.schoolName } : {}),
            ...(savedTz ? { timezone: savedTz } : {}),
            ...(freshWorkingDays ? { workingDays: freshWorkingDays } : {}),
            ...(shouldClearWorkingDays ? { clearWorkingDays: true } : {}),
          });
        }
        setSettingsError(true);
      }

      const [attSettled, halfLeaveSettled] = await Promise.allSettled([
        schoolFunctions.teacher_attendance
          ? withTimeout(
              getTodayAttendance({
                schoolId: session.schoolId,
                teacherId: session.teacherId,
                timezone: resolvedTz,
              }),
              'get_today_attendance'
            )
          : Promise.resolve(null),
        withTimeout(getMyHalfLeave(), 'get_my_half_leave'),
      ]);

      if (schoolFunctions.teacher_attendance) {
        if (attSettled.status === 'fulfilled' && attSettled.value) {
          if (attSettled.value.error) {
            setErrorMessage(attSettled.value.error);
          } else if (attSettled.value.record) {
            setAttendance(attSettled.value.record);
          } else {
            setAttendance(null);
          }
        } else if (attSettled.status === 'rejected') {
          setErrorMessage(
            attSettled.reason?.message ||
              'Could not load attendance status. Please check connection.'
          );
        }
      } else {
        setAttendance(null);
      }

      if (halfLeaveSettled.status === 'fulfilled' && !halfLeaveSettled.value.error && halfLeaveSettled.value.info) {
        const hlInfo = halfLeaveSettled.value.info;
        setHalfLeave(hlInfo);
        if (hlInfo.workingDays) {
          setLiveWorkingDays(hlInfo.workingDays);
          onSchoolMetaResolvedRef.current?.({ workingDays: hlInfo.workingDays });
        }
      }
      setNowTick(Date.now());
    } catch (err: any) {
      console.warn('Could not load attendance data:', err);
      if (schoolFunctions.teacher_attendance) {
        setErrorMessage(
          isConnectionError(err)
            ? CONNECTION_ERROR_MESSAGE
            : 'Could not load attendance status. Please check connection.'
        );
      }
    } finally {
      setLoading(false);
      setInitialLoading(false);
    }
  }, [session.schoolId, session.teacherId, session.whatsappNumber, session.pin, session.schoolTimezone, schoolFunctions.teacher_attendance]);

  const loadAnnouncements = useCallback(async () => {
    if (!schoolFunctions.announcements) {
      setAnnouncements([]);
      onAnnouncementsLoadedRef.current?.([]);
      return;
    }
    try {
      const pin = session.pin || getStoredSession()?.pin || '';
      if (!session.teacherId || !pin) return;
      const res = await withTimeout(
        getMyAnnouncements(session.teacherId, pin, 30),
        'get_my_announcements'
      );
      setAnnouncements(res.announcements);
      onAnnouncementsLoadedRef.current?.(res.announcements);
    } catch {
      // Silent fallback: never block Today screen on announcement failure
    }
  }, [session.teacherId, session.pin, schoolFunctions.announcements]);

  const loadRemarksSummary = useCallback(async () => {
    if (!schoolFunctions.monthly_report) {
      setRemarksSummary(null);
      setRemarksError(null);
      setRemarksLoading(false);
      return;
    }
    const pin = session.pin || getStoredSession()?.pin || '';
    if (!session.teacherId || !pin) {
      setRemarksSummary(null);
      setRemarksError('Please sign in again to load student reports (get_my_class_remarks).');
      setRemarksLoading(false);
      return;
    }
    setRemarksLoading(true);
    setRemarksError(null);
    try {
      const month = getTodayDateString(liveTimezone).slice(0, 7);
      const res = await withTimeout(
        getMyClassRemarks(session.teacherId, pin, month),
        'get_my_class_remarks'
      );
      if (res.ok) {
        setRemarksSummary(res);
        setRemarksError(null);
      } else {
        setRemarksSummary(null);
        setRemarksError(
          res.error || 'Could not load student reports (get_my_class_remarks). Please try again.'
        );
      }
    } catch (err: any) {
      setRemarksSummary(null);
      setRemarksError(
        err?.message || 'Could not load student reports (get_my_class_remarks). Please try again.'
      );
    } finally {
      setRemarksLoading(false);
    }
  }, [session.teacherId, session.pin, liveTimezone, schoolFunctions.monthly_report]);

  const currentMonthStr = getTodayDateString(liveTimezone).slice(0, 7);
  const handleRemarksUpdated = useCallback(
    (updatedMonth: string, updatedStudents: ClassRemarkStudent[]) => {
      if (updatedMonth === currentMonthStr) {
        setRemarksSummary((prev) =>
          prev
            ? { ...prev, students: updatedStudents }
            : {
                ok: true,
                is_head: true,
                class_name: '',
                month: updatedMonth,
                students: updatedStudents,
              }
        );
      }
    },
    [currentMonthStr]
  );

  const loadLeaveSummary = useCallback(async () => {
    try {
      const pin = session.pin || getStoredSession()?.pin || '';
      if (!session.teacherId || !pin) return;
      const res = await withTimeout(
        getClassLeaveApplications(session.teacherId, pin),
        'get_class_leave_applications'
      );
      if (res.ok) {
        setLeaveSummary(res);
        onLeaveApplicationsLoadedRef.current?.(res.is_head, res.applications);
      }
    } catch {
      // Silent fallback: never block Today screen if leave applications fail
    }
  }, [session.teacherId, session.pin]);

  const loadTransferSummary = useCallback(async () => {
    try {
      const pin = session.pin || getStoredSession()?.pin || '';
      if (!session.teacherId || !pin) return;
      const res = await withTimeout(
        getMyTransferRequests(session.teacherId, pin),
        'get_my_transfer_requests'
      );
      if (res.ok) {
        const pendingCount = res.incoming.filter((r) => r.status === 'pending').length;
        setPendingTransferCount(pendingCount);
        onTransferRequestsLoadedRef.current?.(res.incoming, res.outgoing);
      }
    } catch {
      // Silent fallback: never block Today screen if transfer requests fail
    }
  }, [session.teacherId, session.pin]);

  useEffect(() => {
    void Promise.allSettled([
      loadData(),
      loadAnnouncements(),
      loadRemarksSummary(),
      loadLeaveSummary(),
      loadTransferSummary(),
    ]);
    // Poll every 30 seconds to update cutoff status and sync with backend settings
    const timer = setInterval(() => {
      void loadData();
      void loadAnnouncements();
    }, 30000);
    // Lightweight 15s tick to update minutes remaining / lock status
    const ticker = setInterval(() => {
      setNowTick(Date.now());
    }, 15000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadData();
      }
    };
    const handleFocus = () => {
      void loadData();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    return () => {
      clearInterval(timer);
      clearInterval(ticker);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [loadData, loadAnnouncements, loadRemarksSummary, loadLeaveSummary, loadTransferSummary]);

  const handleOpenHalfLeavePanel = async () => {
    setHalfLeaveNotice(null);
    setApplyResultMessage(null);
    setPanelError(null);
    setUsedTimetableFallback(false);
    setShowHalfLeavePanel(true);
    setPanelLoading(true);
    try {
      const effectivePin = session.pin || getStoredSession()?.pin || '';
      const [profileSettled, schoolSettled] = await Promise.allSettled([
        effectivePin
          ? withTimeout(
              fetchFreshTeacherProfile(
                {
                  teacherId: session.teacherId,
                  phone: session.whatsappNumber,
                  pin: effectivePin,
                  schoolId: session.schoolId,
                },
                { force: true }
              ),
              'fetch_teacher_profile'
            )
          : Promise.resolve(null),
        withTimeout(getSchoolDetails(session.schoolId, { force: true }), 'get_school_details'),
      ]);

      const freshProfile = profileSettled.status === 'fulfilled' ? profileSettled.value : null;
      const freshSchool = schoolSettled.status === 'fulfilled' ? schoolSettled.value : null;

      const resolvedTz =
        (freshSchool?.timezoneFromServer && freshSchool.school?.timezone) ||
        freshProfile?.schoolTimezone ||
        getSavedSchoolTimezone(session.schoolId) ||
        liveTimezoneRef.current ||
        session.schoolTimezone ||
        'UTC';

      if (freshSchool?.loadedFromServer && freshSchool.settings) {
        setSettings(freshSchool.settings);
        setLiveTimezone(resolvedTz);
      }
      const panelClearWorkingDays = Boolean(
        freshProfile?.ok && freshProfile?.hasWorkingDaysField && !freshProfile.workingDays
      );
      if (freshProfile?.workingDays) {
        setLiveWorkingDays(freshProfile.workingDays);
      } else if (panelClearWorkingDays) {
        setLiveWorkingDays(undefined);
      }
      if (freshProfile?.workingDays || panelClearWorkingDays || freshProfile?.schoolName || resolvedTz) {
        onSchoolMetaResolvedRef.current?.({
          ...(freshProfile?.schoolName ? { schoolName: freshProfile.schoolName } : {}),
          ...(resolvedTz ? { timezone: resolvedTz } : {}),
          ...(freshProfile?.workingDays ? { workingDays: freshProfile.workingDays } : {}),
          ...(panelClearWorkingDays ? { clearWorkingDays: true } : {}),
        });
      }

      const combined = await withTimeout(
        getRemainingPeriodsForHalfLeave({
          schoolId: session.schoolId,
          teacherId: session.teacherId,
          timezone: resolvedTz,
        }),
        'get_my_half_leave_periods'
      );

      if (combined.info) {
        setPanelInfo(combined.info);
        setHalfLeave(combined.info);
        if (combined.info.workingDays) {
          setLiveWorkingDays(combined.info.workingDays);
          onSchoolMetaResolvedRef.current?.({ workingDays: combined.info.workingDays });
        }
      }
      setPanelPeriods(combined.periods);
      setUsedTimetableFallback(combined.usedTimetableFallback);
      if (combined.error && combined.periods.length === 0) {
        setPanelError(combined.error);
      }
    } catch (err: any) {
      setPanelError(err?.message || 'Could not load half leave details. Please try again.');
    } finally {
      setPanelLoading(false);
    }
  };

  const getApplyMessage = (code: ApplyHalfLeaveResultCode, rpcError?: string): string => {
    switch (code) {
      case 'applied':
        return 'Done. Your remaining periods will be covered.';
      case 'pending':
        return "Sent. Your half leave is waiting for your principal's approval.";
      case 'not_present':
        return 'You can take half leave only after you mark yourself present.';
      case 'no_timetable':
        return rpcError
          ? `Half leave could not be applied (${rpcError}).`
          : usedTimetableFallback || panelPeriods.length > 0
            ? "Server returned no_timetable (apply_my_half_leave): today's daily_timetable rows haven't been generated yet even though period_timetable lists your period. Ask your principal to generate/sync today's daily timetable on the server."
            : "Half leave opens after today's timetable is ready.";
      case 'day_over':
        return rpcError
          ? `Half leave could not be applied (${rpcError}).`
          : usedTimetableFallback || panelPeriods.length > 0
            ? "Server returned day_over (apply_my_half_leave): today's daily_timetable appears empty or the server treats today as non-working even though period_timetable lists your remaining period. Check teacher working_days (ISO 6=Sat) and daily_timetable generation."
            : 'The school day is over. There are no periods left to hand over.';
      case 'nothing_left':
        return rpcError
          ? `Half leave could not be applied (${rpcError}).`
          : usedTimetableFallback || panelPeriods.length > 0
            ? "Server returned nothing_left (apply_my_half_leave): no matching daily_timetable row exists for your remaining period today (only weekly period_timetable has it). Backend must generate daily_timetable rows for today (including Sat=6) or fall back to period_timetable."
            : 'You have no periods left today to hand over.';
      case 'already':
        return 'You have already applied for half leave today.';
      case 'too_early':
        return 'Half leave opens when school starts.';
      case 'connection_error':
        return rpcError || CONNECTION_ERROR_MESSAGE;
      default:
        return rpcError || 'Could not apply half leave (apply_my_half_leave). Please try again.';
    }
  };

  const handleApplyHalfLeave = async () => {
    setApplyingHalfLeave(true);
    setApplyResultMessage(null);
    try {
      const { code, error: rpcError } = await applyMyHalfLeave();
      const message = getApplyMessage(code, rpcError);
      if (code === 'applied' || code === 'pending') {
        setShowHalfLeavePanel(false);
        setHalfLeaveNotice({ type: 'success', text: message });
        await loadData();
      } else {
        setApplyResultMessage(message);
        if (code === 'already') {
          await loadData();
        }
      }
    } catch (err: any) {
      setApplyResultMessage(err?.message || 'Could not apply half leave (apply_my_half_leave). Please try again.');
    } finally {
      setApplyingHalfLeave(false);
    }
  };

  const handleCancelHalfLeave = async () => {
    setCancellingHalfLeave(true);
    setHalfLeaveNotice(null);
    try {
      const { code, error: rpcError } = await cancelMyHalfLeave();
      if (code === 'cancelled') {
        setHalfLeaveNotice({ type: 'success', text: 'Your half leave is cancelled.' });
      } else if (code === 'too_late') {
        setHalfLeaveNotice({
          type: 'error',
          text: rpcError || 'It is too late to cancel now. Please talk to your principal.',
        });
      } else if (code === 'connection_error') {
        setHalfLeaveNotice({ type: 'error', text: rpcError || CONNECTION_ERROR_MESSAGE });
      } else {
        setHalfLeaveNotice({
          type: 'error',
          text: rpcError || 'Could not cancel half leave (cancel_my_half_leave). Please try again.',
        });
      }
      await loadData();
    } catch (err: any) {
      setHalfLeaveNotice({
        type: 'error',
        text: err?.message || 'Could not cancel half leave (cancel_my_half_leave). Please try again.',
      });
    } finally {
      setCancellingHalfLeave(false);
    }
  };

  // Handle clicking one of the three big buttons: PRESENT / ABSENT / LATE
  const handleSelectStatus = async (status: 'present' | 'absent' | 'late') => {
    setErrorMessage(null);
    setSuccessToast(null);

    // Always check fresh server cutoff right before submitting
    invalidateSchoolCache(session.schoolId);
    const freshSchool = await getSchoolDetails(session.schoolId, { force: true }).catch(() => null);
    const effectiveSettings =
      freshSchool?.loadedFromServer && freshSchool.settings ? freshSchool.settings : settings;
    const effectiveTz =
      freshSchool?.loadedFromServer && freshSchool.school?.timezone
        ? freshSchool.school.timezone
        : liveTimezone;
    if (freshSchool?.loadedFromServer && freshSchool.settings) {
      setSettings(freshSchool.settings);
      setLiveTimezone(effectiveTz);
      setSettingsLoaded(true);
      setSettingsError(false);
    }

    const cutoff = isCutoffPassed(effectiveSettings.cutoff_time, effectiveTz);
    if (cutoff.passed) {
      setErrorMessage(`Attendance locked at ${cutoff.cutoffFormatted} in school timezone (${effectiveTz}). Changes are closed.`);
      return;
    }

    setSubmitting(status);
    try {
      const result = await submitTodayAttendance({
        schoolId: session.schoolId,
        teacherId: session.teacherId,
        timezone: effectiveTz,
        cutoffTime: effectiveSettings.cutoff_time,
        status,
        phone: session.whatsappNumber,
        pin: session.pin || getStoredSession()?.pin,
      });

      if (result.success && result.record) {
        setAttendance(result.record);
        const statusLabel = status === 'present' ? 'Present' : status === 'absent' ? 'Absent' : 'Late';
        setSuccessToast(`Saved: Marked as ${statusLabel} for today.`);
        setTimeout(() => setSuccessToast(null), 4000);
        const halfLeaveRes = await getMyHalfLeave();
        if (!halfLeaveRes.error && halfLeaveRes.info) {
          setHalfLeave(halfLeaveRes.info);
        }
      } else if (result.locked) {
        setErrorMessage(result.error || 'Cutoff has passed. Response is locked.');
        loadData();
      } else {
        setErrorMessage(result.error || 'Failed to save attendance.');
      }
    } catch (err: any) {
      setErrorMessage(
        isConnectionError(err)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not save your attendance. Please try again.'
      );
    } finally {
      setSubmitting(null);
    }
  };

  void nowTick;
  const cutoffInfo = isCutoffPassed(settings.cutoff_time, liveTimezone);
  const todayDateStr = getTodayDateString(liveTimezone);
  const friendlyDate = formatFriendlyDate(todayDateStr, liveTimezone);
  const currentSchoolTime = getCurrentSchoolTime(liveTimezone);

  const vacStart = settings.vacation_start ? String(settings.vacation_start).slice(0, 10) : null;
  const vacEnd = settings.vacation_end ? String(settings.vacation_end).slice(0, 10) : null;
  const isInVacationRange = Boolean(
    vacStart &&
      vacEnd &&
      /^\d{4}-\d{2}-\d{2}$/.test(vacStart) &&
      /^\d{4}-\d{2}-\d{2}$/.test(vacEnd) &&
      todayDateStr >= vacStart &&
      todayDateStr <= vacEnd
  );
  const vacationMessage =
    typeof settings.vacation_message === 'string' && settings.vacation_message.trim().length > 0
      ? settings.vacation_message.trim()
      : null;
  const isFullVacationDay = isInVacationRange && settings.vacation_attendance_required !== true;
  const isEventDay = isInVacationRange && settings.vacation_attendance_required === true;

  // Determine effective status:
  // On a teacher's non-working day (when no explicit attendance record exists), never mark false No Reply or Absent.
  const isNonWorkingToday = Boolean(
    liveWorkingDays && !isWorkingDayOnDate(liveWorkingDays, todayDateStr)
  );
  const isLocked = cutoffInfo.passed;
  const keepNoReply = settings.no_reply_stays_no_reply !== false;
  const currentStatus: AttendanceStatus = attendance
    ? attendance.status
    : isNonWorkingToday
      ? 'pending'
      : isLocked
        ? keepNoReply
          ? 'no_reply'
          : 'absent'
        : 'pending';
  const isUnrepliedAfterCutoff = !attendance && isLocked && !isNonWorkingToday;

  if (initialLoading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
        <RefreshCw className="w-6 h-6 text-[#1D0410] dark:text-white animate-spin mb-2.5" />
        <p className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
          Loading…
        </p>
      </div>
    );
  }

  return (
    <div
      className={`flex-1 flex flex-col p-5 pb-8 overflow-y-auto ${
        schoolFunctions.teacher_attendance ? 'justify-between' : 'justify-start'
      }`}
    >
      <div className="space-y-4">
        {/* Date & School Time Banner */}
        <div className="flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider">
              {schoolFunctions.teacher_attendance ? "Today's Attendance" : 'Today'}
            </span>
            <h2 className="text-lg font-bold text-[#1D0410] dark:text-white leading-tight">
              {friendlyDate}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              setHalfLeaveNotice(null);
              loadData();
              void loadAnnouncements();
              void loadRemarksSummary();
              void loadLeaveSummary();
              void loadTransferSummary();
            }}
            disabled={loading}
            aria-label="Refresh attendance"
            className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 flex items-center justify-center hover:bg-neutral-200 dark:hover:bg-[#262626] transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Feedback alerts */}
        {schoolFunctions.teacher_attendance && errorMessage && (
          <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>{errorMessage}</span>
          </div>
        )}

        {schoolFunctions.teacher_attendance && (
        isFullVacationDay ? (
          <div className="mt-2 p-6 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] text-center shadow-sm space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white flex items-center justify-center mx-auto">
              <Sun className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-bold text-[#1D0410] dark:text-white">
                {vacationMessage || 'School is on vacation'}
              </h3>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Vacation: {formatVacationDate(vacStart!, session.schoolTimezone)} to{' '}
                {formatVacationDate(vacEnd!, session.schoolTimezone)}. No attendance is needed.
              </p>
            </div>
          </div>
        ) : (
          <>
            {isEventDay && (
              <div className="p-3.5 rounded-2xl bg-[#1D0410] dark:bg-[#1A1A1A] border border-[#FFFFFF] text-white shadow-sm flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-white/15 text-white flex items-center justify-center shrink-0">
                  <CalendarDays className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white leading-snug">
                    {vacationMessage || 'No periods today'}
                  </p>
                  {vacationMessage && (
                    <p className="text-xs text-neutral-200 mt-0.5">
                      No periods today
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Cutoff Status Card */}
            <div
              className={`p-3.5 rounded-2xl border border-[#FFFFFF] transition-colors ${
                isLocked || isNonWorkingToday
                  ? 'bg-neutral-50 dark:bg-[#1A1A1A] text-neutral-800 dark:text-neutral-200'
                  : 'bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {isNonWorkingToday && !attendance ? (
                    <CalendarDays className="w-4 h-4 text-[#C9A227] shrink-0" />
                  ) : isLocked ? (
                    <Lock className="w-4 h-4 text-neutral-500 shrink-0" />
                  ) : (
                    <Clock3 className="w-4 h-4 text-[#1D0410] dark:text-white shrink-0" />
                  )}
                  <span className="text-xs font-semibold">
                    {isNonWorkingToday && !attendance
                      ? `Off Day (${liveWorkingDays}) · Not a Working Day`
                      : !settingsLoaded && settingsError
                        ? 'Could not load latest cutoff time'
                        : isLocked
                          ? `Cutoff Passed (${cutoffInfo.cutoffFormatted}) · Responses Locked`
                          : `Cutoff at ${cutoffInfo.cutoffFormatted} · ${cutoffInfo.minutesRemaining}m remaining`}
                  </span>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                  {currentSchoolTime.timeString}
                </span>
              </div>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1 leading-relaxed">
                {isNonWorkingToday && !attendance
                  ? 'Today is outside your working days. You will not be marked No Reply or Absent.'
                  : !settingsLoaded && settingsError
                    ? 'Tap Refresh above to fetch the latest cutoff time from school settings.'
                    : isLocked
                      ? isUnrepliedAfterCutoff
                        ? keepNoReply
                          ? 'Attendance for today is finalized. No reply was received — marked No Reply.'
                          : 'Attendance for today is finalized. No reply was received — marked Absent.'
                        : 'Attendance for today is now finalized.'
                      : attendance
                        ? `Saved as ${attendance.status.toUpperCase()}. Tap any button below to change before ${cutoffInfo.cutoffFormatted}.`
                        : 'You can change your response freely until the school cutoff time.'}
              </p>
            </div>

            {successToast && (
              <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0 text-emerald-600" />
                <span>{successToast}</span>
              </div>
            )}

        {/* The Core Question */}
        <div className="pt-2 text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1">
            Morning Check-in
          </p>
          <h3 className="text-2xl font-bold text-[#1D0410] dark:text-white tracking-tight">
            Are you available today?
          </h3>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
            Tap a button below to save your attendance
          </p>
        </div>

        {/* THREE BIG TOUCH BUTTONS: PRESENT / ABSENT / LATE */}
        <div className="space-y-3 pt-2">
          {/* PRESENT BUTTON */}
          <button
            type="button"
            disabled={isLocked || submitting !== null}
            onClick={() => handleSelectStatus('present')}
            className={`w-full min-h-[68px] px-5 rounded-2xl flex items-center justify-between transition-all duration-200 border ios-active ${
              currentStatus === 'present'
                ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border-[#FFFFFF] shadow-sm'
                : 'bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white border-neutral-200 dark:border-neutral-800 hover:border-[#FFFFFF]'
            } ${isLocked ? 'opacity-70 cursor-not-allowed' : 'active:scale-[0.98]'}`}
          >
            <div className="flex items-center gap-3.5">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
                  currentStatus === 'present'
                    ? 'bg-white/15 dark:bg-[#0A0A0A]/10 text-white dark:text-[#0A0A0A]'
                    : 'bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white'
                }`}
              >
                <CheckCircle2 className="w-6 h-6 stroke-[2.2]" />
              </div>
              <div className="text-left">
                <span className="text-lg font-bold tracking-tight flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  PRESENT
                </span>
                <span
                  className={`text-xs block ${
                    currentStatus === 'present'
                      ? 'text-neutral-300 dark:text-neutral-600'
                      : 'text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  I am at school & ready to teach
                </span>
              </div>
            </div>

            {currentStatus === 'present' ? (
              <span className="px-2.5 py-1 rounded-full bg-white/15 dark:bg-[#0A0A0A]/10 text-xs font-semibold tracking-wide">
                Active
              </span>
            ) : !isLocked && attendance ? (
              <span className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 shrink-0">
                Change
              </span>
            ) : null}
          </button>

          {/* ABSENT BUTTON */}
          <button
            type="button"
            disabled={isLocked || submitting !== null}
            onClick={() => handleSelectStatus('absent')}
            className={`w-full min-h-[68px] px-5 rounded-2xl flex items-center justify-between transition-all duration-200 border ios-active ${
              currentStatus === 'absent'
                ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border-[#FFFFFF] shadow-sm'
                : 'bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white border-neutral-200 dark:border-neutral-800 hover:border-[#FFFFFF]'
            } ${isLocked ? 'opacity-70 cursor-not-allowed' : 'active:scale-[0.98]'}`}
          >
            <div className="flex items-center gap-3.5">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
                  currentStatus === 'absent'
                    ? 'bg-white/15 dark:bg-[#0A0A0A]/10 text-white dark:text-[#0A0A0A]'
                    : 'bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white'
                }`}
              >
                <XCircle className="w-6 h-6 stroke-[2.2]" />
              </div>
              <div className="text-left">
                <span className="text-lg font-bold tracking-tight flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                  ABSENT
                </span>
                <span
                  className={`text-xs block ${
                    currentStatus === 'absent'
                      ? 'text-neutral-300 dark:text-neutral-600'
                      : 'text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  Cannot attend today (triggers cover)
                </span>
              </div>
            </div>

            {currentStatus === 'absent' ? (
              <span className="px-2.5 py-1 rounded-full bg-white/15 dark:bg-[#0A0A0A]/10 text-xs font-semibold tracking-wide">
                Active
              </span>
            ) : !isLocked && attendance ? (
              <span className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 shrink-0">
                Change
              </span>
            ) : null}
          </button>

          {/* LATE BUTTON */}
          <button
            type="button"
            disabled={isLocked || submitting !== null}
            onClick={() => handleSelectStatus('late')}
            className={`w-full min-h-[68px] px-5 rounded-2xl flex items-center justify-between transition-all duration-200 border ios-active ${
              currentStatus === 'late'
                ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border-[#FFFFFF] shadow-sm'
                : 'bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white border-neutral-200 dark:border-neutral-800 hover:border-[#FFFFFF]'
            } ${isLocked ? 'opacity-70 cursor-not-allowed' : 'active:scale-[0.98]'}`}
          >
            <div className="flex items-center gap-3.5">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
                  currentStatus === 'late'
                    ? 'bg-white/15 dark:bg-[#0A0A0A]/10 text-white dark:text-[#0A0A0A]'
                    : 'bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white'
                }`}
              >
                <Clock3 className="w-6 h-6 stroke-[2.2]" />
              </div>
              <div className="text-left">
                <span className="text-lg font-bold tracking-tight flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                  LATE
                </span>
                <span
                  className={`text-xs block ${
                    currentStatus === 'late'
                      ? 'text-neutral-300 dark:text-neutral-600'
                      : 'text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  On the way · Arriving shortly
                </span>
              </div>
            </div>

            {currentStatus === 'late' ? (
              <span className="px-2.5 py-1 rounded-full bg-white/15 dark:bg-[#0A0A0A]/10 text-xs font-semibold tracking-wide">
                Active
              </span>
            ) : !isLocked && attendance ? (
              <span className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 shrink-0">
                Change
              </span>
            ) : null}
          </button>
        </div>

        {/* Half Leave feedback notice */}
        {halfLeaveNotice && (
          <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
            {halfLeaveNotice.type === 'success' ? (
              <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            )}
            <span>{halfLeaveNotice.text}</span>
          </div>
        )}
          </>
        )
        )}
      </div>

      {/* Saved Status Summary Card */}
      {schoolFunctions.teacher_attendance && !isFullVacationDay && (
        <div className="mt-6 pt-4 border-t border-neutral-200 dark:border-neutral-800">
          <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider">
                Recorded Response
              </span>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                {currentStatus === 'present' && (
                  <>
                    <div className="w-3 h-3 rounded-full bg-emerald-500" />
                    <span className="text-sm font-bold text-[#1D0410] dark:text-white">
                      Marked Present
                    </span>
                  </>
                )}
                {currentStatus === 'absent' && (
                  <>
                    <div className="w-3 h-3 rounded-full bg-rose-500" />
                    <span className="text-sm font-bold text-[#1D0410] dark:text-white">
                      Marked Absent
                    </span>
                  </>
                )}
                {currentStatus === 'late' && (
                  <>
                    <div className="w-3 h-3 rounded-full bg-amber-500" />
                    <span className="text-sm font-bold text-[#1D0410] dark:text-white">
                      Marked Late
                    </span>
                  </>
                )}
                {currentStatus === 'no_reply' && (
                  <>
                    <div className="w-3 h-3 rounded-full bg-neutral-400" />
                    <span className="text-sm font-bold text-neutral-600 dark:text-neutral-400">
                      No Reply (Cutoff Passed)
                    </span>
                  </>
                )}
                {currentStatus === 'pending' && (
                  <>
                    <div className="w-3 h-3 rounded-full bg-amber-400 animate-ping" />
                    <span className="text-sm font-bold text-[#1D0410] dark:text-white">
                      Awaiting Response
                    </span>
                  </>
                )}
              </div>

              {attendance?.updated_at && (
                <span className="text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                  {new Date(attendance.updated_at).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              )}
            </div>

            {currentStatus === 'absent' && (
              <p className="text-xs text-neutral-700 dark:text-neutral-300 mt-2 bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 p-2 rounded-lg">
                Check the <strong>Timetable</strong> tab to see which colleagues are covering your scheduled periods today.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Always-visible Half Leave Card */}
      <div className="mt-6 pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
        <div className="flex items-center gap-2 px-1">
          <CalendarClock className="w-4 h-4 text-[#C9A227] shrink-0" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Half Leave
          </h3>
        </div>

        {halfLeave?.status && halfLeave.status !== 'cancelled' ? (
          <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug flex items-center gap-2">
                  {halfLeave.status === 'pending' && (
                    <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                  )}
                  {halfLeave.status === 'rejected' && (
                    <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                  )}
                  {(halfLeave.status === 'applied' || halfLeave.status === 'approved') && (
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  )}
                  <span>
                    {(halfLeave.status === 'applied' || halfLeave.status === 'approved') &&
                      `On half leave from Period ${halfLeave.fromPeriod ?? ''}`}
                    {halfLeave.status === 'pending' &&
                      `Pending approval from Period ${halfLeave.fromPeriod ?? ''}`}
                    {halfLeave.status === 'rejected' && 'Half leave was not approved'}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={handleOpenHalfLeavePanel}
                className="min-h-[36px] px-3 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-xs font-semibold text-[#1D0410] dark:text-white shrink-0"
              >
                Details
              </button>
            </div>

            {halfLeave.canCancel && (
              <button
                type="button"
                onClick={handleCancelHalfLeave}
                disabled={cancellingHalfLeave}
                className="w-full h-11 rounded-xl bg-white dark:bg-[#0A0A0A] hover:bg-neutral-100 dark:hover:bg-[#262626] border border-neutral-300 dark:border-neutral-700 text-[#1D0410] dark:text-white font-semibold text-xs flex items-center justify-center transition-colors disabled:opacity-50 min-h-[44px]"
              >
                {cancellingHalfLeave ? 'Cancelling...' : 'Cancel Half Leave'}
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={handleOpenHalfLeavePanel}
            className="w-full min-h-[56px] p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] hover:bg-neutral-50 dark:hover:bg-[#262626] border border-[#FFFFFF] shadow-sm flex items-center justify-between gap-3 text-left transition-all active:scale-[0.98] ios-active"
          >
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                Request Half Leave
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                {currentStatus === 'present' || currentStatus === 'late'
                  ? halfLeave?.inSchoolTime
                    ? 'Hand over your remaining periods today'
                    : 'Available during school hours'
                  : 'Available after check-in on a school day'}
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
          </button>
        )}
      </div>

      {/* Period Transfer Card */}
      <div className="mt-6 pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
        <div className="flex items-center gap-2 px-1">
          <ArrowLeftRight className="w-4 h-4 text-[#C9A227] shrink-0" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Period Transfer
          </h3>
        </div>
        <button
          type="button"
          onClick={() => setShowPeriodTransfer(true)}
          className="w-full min-h-[56px] p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] hover:bg-neutral-50 dark:hover:bg-[#262626] border border-[#FFFFFF] shadow-sm flex items-center justify-between gap-3 text-left transition-all active:scale-[0.98] ios-active"
        >
          <span className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
            {pendingTransferCount > 0
              ? `${pendingTransferCount} pending ${pendingTransferCount === 1 ? 'request' : 'requests'}`
              : 'Transfer a period or view requests'}
          </span>
          <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
        </button>
      </div>

      {/* Head-Teacher Leave Applications Card */}
      {leaveSummary?.ok && leaveSummary.is_head && (() => {
        const pendingCount = leaveSummary.applications.filter(
          (a) => a.status === 'pending'
        ).length;
        if (pendingCount === 0) return null;
        return (
          <div className="mt-6 pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
            <div className="flex items-center gap-2 px-1">
              <CalendarClock className="w-4 h-4 text-[#C9A227] shrink-0" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Leave Applications
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowLeaveApplications(true)}
              className="w-full min-h-[56px] p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] hover:bg-neutral-50 dark:hover:bg-[#262626] border border-[#FFFFFF] shadow-sm flex items-center justify-between gap-3 text-left transition-all active:scale-[0.98] ios-active"
            >
              <span className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                {pendingCount} pending {pendingCount === 1 ? 'application' : 'applications'}
              </span>
              <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
            </button>
          </div>
        );
      })()}

      {/* Student Reports / Teacher Remark Card (always visible when monthly_report is enabled) */}
      {schoolFunctions.monthly_report && (
        <div className="mt-6 pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
          <div className="flex items-center gap-2 px-1">
            <ClipboardEdit className="w-4 h-4 text-[#C9A227] shrink-0" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              Student Reports
            </h3>
          </div>

          {remarksLoading && !remarksSummary ? (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm flex items-center gap-2.5 text-xs font-medium text-neutral-500 dark:text-neutral-400">
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
              <span>Loading student reports...</span>
            </div>
          ) : remarksError ? (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 shadow-sm flex items-center justify-between gap-3 text-xs text-neutral-800 dark:text-neutral-200">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{remarksError}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadRemarksSummary()}
                className="min-h-[36px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold shrink-0"
              >
                Retry
              </button>
            </div>
          ) : remarksSummary?.ok &&
              !remarksSummary.is_head &&
              !(isHeadDetected || session.isHeadTeacher || Boolean(session.classId) || leaveSummary?.is_head) ? (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm">
              <p className="text-xs font-medium text-neutral-600 dark:text-neutral-300 leading-relaxed">
                You are not a head teacher, so remarks are not available.
              </p>
            </div>
          ) : (remarksSummary?.ok && !remarksSummary.is_head && (isHeadDetected || session.isHeadTeacher || Boolean(session.classId) || leaveSummary?.is_head)) ? (
            <button
              type="button"
              onClick={() => (onOpenHeadTab ? onOpenHeadTab() : setShowStudentReports(true))}
              className="w-full min-h-[56px] p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] hover:bg-neutral-50 dark:hover:bg-[#262626] border border-[#FFFFFF] shadow-sm flex items-center justify-between gap-3 text-left transition-all active:scale-[0.98] ios-active"
            >
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                  Open Head Class — Attendance & Remarks
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                  Mark student attendance and write monthly remarks
                </p>
              </div>
              <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
            </button>
          ) : remarksSummary?.ok && remarksSummary.is_head ? (
            (() => {
              const totalStudents = remarksSummary.students.length;
              const doneStudents = remarksSummary.students.filter(
                (s) => Boolean(s.remark && s.remark.trim().length > 0)
              ).length;
              return (
                <button
                  type="button"
                  onClick={() => setShowStudentReports(true)}
                  className="w-full min-h-[56px] p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] hover:bg-neutral-50 dark:hover:bg-[#262626] border border-[#FFFFFF] shadow-sm flex items-center justify-between gap-3 text-left transition-all active:scale-[0.98] ios-active"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                      Write monthly reports — {doneStudents} of {totalStudents} done
                    </p>
                    {remarksSummary.class_name && (
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                        {remarksSummary.class_name}
                      </p>
                    )}
                  </div>
                  <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                </button>
              );
            })()
          ) : (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                Could not check your class remarks.
              </span>
              <button
                type="button"
                onClick={() => void loadRemarksSummary()}
                className="min-h-[36px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold shrink-0"
              >
                Retry
              </button>
            </div>
          )}
        </div>
      )}

      {/* Announcements Section (today only) */}
      {(() => {
        if (!schoolFunctions.announcements) return null;
        const todayAnnouncements = announcements.filter((item) =>
          isAnnouncementFromToday(item.created_at)
        );
        if (todayAnnouncements.length === 0) return null;
        return (
          <div className="mt-6 pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
            <div className="flex items-center gap-2 px-1">
              <Megaphone className="w-4 h-4 text-[#C9A227] shrink-0" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Announcements
              </h3>
            </div>
            <div className="space-y-2.5">
              {todayAnnouncements.map((item) => (
                <div
                  key={item.id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    {item.title && (
                      <h4 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                        {item.title}
                      </h4>
                    )}
                    {item.created_at && (
                      <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 whitespace-nowrap shrink-0">
                        {formatAnnouncementDate(item.created_at, liveTimezone)}
                      </span>
                    )}
                  </div>
                  {item.body && (
                    <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
                      {item.body}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {/* Half Leave Panel Modal */}
      {showHalfLeavePanel && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl border border-[#FFFFFF] max-h-[85vh] flex flex-col">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto mb-4 sm:hidden shrink-0" />
            <div className="flex items-center justify-between mb-3 shrink-0">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                Half Leave
              </h3>
              <button
                type="button"
                onClick={() => setShowHalfLeavePanel(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-600 dark:text-neutral-300 flex items-center justify-center hover:bg-neutral-200 dark:hover:bg-[#262626]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-0.5">
              {halfLeave?.status && halfLeave.status !== 'cancelled' && (
                <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                    Today&apos;s Status
                  </p>
                  <p className="text-sm font-semibold text-[#1D0410] dark:text-white leading-snug">
                    {(halfLeave.status === 'applied' || halfLeave.status === 'approved') &&
                      `You are on half leave from Period ${halfLeave.fromPeriod ?? ''}.`}
                    {halfLeave.status === 'pending' &&
                      `Half leave from Period ${halfLeave.fromPeriod ?? ''} — waiting for your principal's approval.`}
                    {halfLeave.status === 'rejected' && 'Your half leave was not approved.'}
                  </p>
                  {halfLeave.canCancel && (
                    <button
                      type="button"
                      onClick={handleCancelHalfLeave}
                      disabled={cancellingHalfLeave}
                      className="w-full min-h-[44px] h-11 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-[#1D0410] dark:text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {cancellingHalfLeave ? 'Cancelling...' : 'Cancel Half Leave'}
                    </button>
                  )}
                </div>
              )}

              {(isFullVacationDay || (currentStatus !== 'present' && currentStatus !== 'late')) &&
                (!halfLeave?.status || halfLeave.status === 'cancelled') && (
                  <div className="p-4 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
                    Half leave can be requested after you check in as Present or Late on a school day.
                  </div>
                )}

              {panelLoading && (
                <p className="text-xs text-neutral-500 dark:text-neutral-400 py-4 text-center">
                  Checking your remaining periods...
                </p>
              )}

              {!panelLoading && panelError && (
                <div className="p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{panelError}</span>
                </div>
              )}

              {!panelLoading && !panelError && panelInfo && !isFullVacationDay && (currentStatus === 'present' || currentStatus === 'late') && (
                <>
                  {panelPeriods.length === 0 && panelInfo.dayOver ? (
                    <div className="p-4 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
                      The school day is over. There are no periods left to hand over.
                    </div>
                  ) : panelPeriods.length === 0 ? (() => {
                    const workingSet = parseWorkingDayIndexes(liveWorkingDays);
                    const todayDow = getDayOfWeekInTimezone(liveTimezone);
                    const dayNamesShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
                    const hasWorkingDays = Boolean(workingSet && liveWorkingDays);
                    const isNonWorkingToday = Boolean(workingSet && !workingSet.has(todayDow));
                    return (
                      <div className="p-4 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed space-y-1">
                        <p className="font-semibold text-[#1D0410] dark:text-white">
                          No remaining periods to hand over today.
                        </p>
                        <p className="text-neutral-500 dark:text-neutral-400">
                          {isInVacationRange
                            ? vacationMessage || 'School is on vacation today, so no regular periods are scheduled.'
                            : isNonWorkingToday && hasWorkingDays
                              ? `Today (${dayNamesShort[todayDow]}) is not one of your working days (${liveWorkingDays}), and no periods are assigned to you today.`
                              : "No remaining periods are assigned to you today, or all of today's periods have already ended."}
                        </p>
                      </div>
                    );
                  })() : (
                    <>
                      <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                        Your periods from Period {panelInfo.currentFromPeriod ?? panelPeriods[0].periodNumber} onwards will be handed over.
                      </p>

                      <div className="space-y-2">
                        {panelPeriods.map((period) => (
                          <div
                            key={`${period.periodNumber}-${period.startTime}`}
                            className="p-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 flex items-start justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 text-xs">
                                <span className="font-bold text-[#1D0410] dark:text-white">
                                  Period {period.periodNumber}
                                </span>
                                <span className="text-neutral-400">·</span>
                                <span className="font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
                                  {period.startTime} - {period.endTime}
                                </span>
                              </div>
                              <p className="text-sm font-bold text-[#1D0410] dark:text-white mt-0.5">
                                {period.subjectName}
                              </p>
                              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                                {period.className}
                                {period.coveringForName ? ` · covering for ${period.coveringForName}` : ''}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>

                      {panelInfo.requiresApproval && (
                        <div className="p-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300">
                          Your principal will see this and approve it.
                        </div>
                      )}
                    </>
                  )}
                </>
              )}

              {applyResultMessage && (
                <div className="p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{applyResultMessage}</span>
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-4 mt-2 border-t border-neutral-200 dark:border-neutral-800 shrink-0">
              <button
                type="button"
                onClick={() => setShowHalfLeavePanel(false)}
                className="flex-1 h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-800 dark:text-neutral-200 text-xs font-semibold min-h-[44px]"
              >
                Close
              </button>
              {!panelLoading &&
                !panelError &&
                !isFullVacationDay &&
                (currentStatus === 'present' || currentStatus === 'late') &&
                panelPeriods.length > 0 && (
                  <button
                    type="button"
                    onClick={handleApplyHalfLeave}
                    disabled={applyingHalfLeave}
                    className="flex-1 h-11 rounded-xl bg-[#1D0410] dark:bg-white hover:bg-[#2A0719] dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold disabled:opacity-50 min-h-[44px]"
                  >
                    {applyingHalfLeave ? 'Sending...' : 'Take Half Leave'}
                  </button>
                )}
            </div>
          </div>
        </div>
      )}
      {/* Student Reports Screen */}
      {schoolFunctions.monthly_report && showStudentReports && (
        <StudentReportsModal
          teacherId={session.teacherId}
          pin={session.pin || getStoredSession()?.pin || ''}
          currentMonth={currentMonthStr}
          initialData={remarksSummary}
          onRemarksUpdated={handleRemarksUpdated}
          onClose={() => {
            setShowStudentReports(false);
            void loadRemarksSummary();
          }}
        />
      )}

      {/* Head-Teacher Leave Applications Modal */}
      {showLeaveApplications && leaveSummary?.ok && (
        <ClassLeaveApplicationsModal
          teacherId={session.teacherId}
          pin={session.pin || getStoredSession()?.pin || ''}
          applications={leaveSummary.applications}
          onApplicationsUpdated={(updated: ClassLeaveApplication[]) => {
            setLeaveSummary((prev) =>
              prev ? { ...prev, applications: updated } : prev
            );
            onLeaveApplicationsLoaded?.(true, updated);
          }}
          onClose={() => {
            setShowLeaveApplications(false);
            void loadLeaveSummary();
          }}
        />
      )}

      {/* Period Transfer Modal */}
      {showPeriodTransfer && (
        <PeriodTransferModal
          teacherId={session.teacherId}
          pin={session.pin || getStoredSession()?.pin || ''}
          schoolId={session.schoolId}
          schoolTimezone={liveTimezone}
          workingDays={liveWorkingDays}
          vacationStart={settings.vacation_start}
          onSchoolMetaResolved={(meta) => {
            if (meta.workingDays) setLiveWorkingDays(meta.workingDays);
            if (meta.timezone) setLiveTimezone(meta.timezone);
            onSchoolMetaResolvedRef.current?.(meta);
          }}
          vacationEnd={settings.vacation_end}
          vacationMessage={settings.vacation_message}
          vacationAttendanceRequired={settings.vacation_attendance_required}
          onRequestsUpdated={(updatedIncoming, updatedOutgoing) => {
            setPendingTransferCount(
              updatedIncoming.filter((r) => r.status === 'pending').length
            );
            onTransferRequestsLoaded?.(updatedIncoming, updatedOutgoing);
          }}
          onTransferMutated={onTransferMutated}
          onClose={() => {
            setShowPeriodTransfer(false);
            void loadTransferSummary();
          }}
        />
      )}
    </div>
  );
};
