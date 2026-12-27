import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  AlertCircle,
  Check,
  ClipboardEdit,
  GraduationCap,
  RefreshCw,
  Users,
} from 'lucide-react';
import {
  ClassRemarkStudent,
  ClassStudentGroup,
  SchoolFunctions,
  TeacherSession,
} from '../../types';
import { getClassStudents } from '../../services/attendanceService';
import { getMyClassRemarks, saveStudentRemark } from '../../services/teacherService';
import { getStoredSession } from '../../services/authService';
import {
  formatMonthYearLabel,
  getPreviousMonthStr,
  getTodayDateString,
} from '../../utils/dateUtils';
import { StudentAttendanceSection } from '../timetable/StudentAttendanceSection';

interface HeadClassTabProps {
  session: TeacherSession;
  schoolFunctions: SchoolFunctions;
  detectedClassName?: string;
}

type HeadTabView = 'attendance' | 'remarks';

export const HeadClassTab: React.FC<HeadClassTabProps> = ({
  session,
  schoolFunctions,
  detectedClassName,
}) => {
  const pin = session.pin || getStoredSession()?.pin || '';
  const currentMonth = getTodayDateString(session.schoolTimezone).slice(0, 7);
  const previousMonth = getPreviousMonthStr(currentMonth);

  const [view, setView] = useState<HeadTabView>('attendance');
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);

  // Student Attendance state
  const [studentGroups, setStudentGroups] = useState<ClassStudentGroup[]>([]);
  const [markingOpen, setMarkingOpen] = useState<boolean>(true);
  const [windowStart, setWindowStart] = useState<string | null>(null);
  const [windowEnd, setWindowEnd] = useState<string | null>(null);
  const [loadingStudents, setLoadingStudents] = useState<boolean>(true);
  const [studentsError, setStudentsError] = useState<string | null>(null);

  // Monthly Remarks state
  const [remarksClassName, setRemarksClassName] = useState<string>(detectedClassName || '');
  const [remarksStudents, setRemarksStudents] = useState<ClassRemarkStudent[]>([]);
  const [remarksFallbackUsed, setRemarksFallbackUsed] = useState<boolean>(false);
  const [remarksDrafts, setRemarksDrafts] = useState<Record<string, string>>({});
  const [loadingRemarks, setLoadingRemarks] = useState<boolean>(false);
  const [remarksError, setRemarksError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedMap, setSavedMap] = useState<Record<string, boolean>>({});
  const [errorMap, setErrorMap] = useState<Record<string, string>>({});

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadStudents = useCallback(async (): Promise<ClassStudentGroup[]> => {
    setLoadingStudents(true);
    setStudentsError(null);
    try {
      const res = await getClassStudents({
        teacherId: session.teacherId,
        timezone: session.schoolTimezone,
        pin,
      });
      if (!mountedRef.current) return [];
      if (res.error) {
        setStudentsError(res.error);
        setStudentGroups([]);
        return [];
      }
      setStudentGroups(res.groups);
      setMarkingOpen(res.markingOpen);
      setWindowStart(res.windowStart);
      setWindowEnd(res.windowEnd);
      if (res.groups[0]?.className) {
        setRemarksClassName((prev) => prev || res.groups[0].className);
      }
      return res.groups;
    } catch {
      if (!mountedRef.current) return [];
      setStudentsError('Could not load students. Please try again.');
      setStudentGroups([]);
      return [];
    } finally {
      if (mountedRef.current) {
        setLoadingStudents(false);
      }
    }
  }, [session.teacherId, session.schoolTimezone, pin]);

  const loadRemarks = useCallback(
    async (monthToLoad: string, fallbackGroups?: ClassStudentGroup[]) => {
      setLoadingRemarks(true);
      setRemarksError(null);
      setRemarksFallbackUsed(false);
      setSavedMap({});
      setErrorMap({});
      try {
        const res = await getMyClassRemarks(session.teacherId, pin, monthToLoad);
        if (!mountedRef.current) return;

        if (res.ok && res.is_head && res.students.length > 0) {
          setRemarksClassName(res.class_name || detectedClassName || '');
          setRemarksStudents(res.students);
          const nextDrafts: Record<string, string> = {};
          res.students.forEach((s) => {
            nextDrafts[s.student_id] = s.remark || '';
          });
          setRemarksDrafts(nextDrafts);
          return;
        }

        if (!res.ok) {
          setRemarksError(res.error || 'Could not load monthly remarks (get_my_class_remarks).');
        }

        // If backend RPC failed or returned is_head: false / empty students, populate roster from get_my_class_students
        const groups = fallbackGroups ?? studentGroups;
        const primaryGroup =
          (session.classId && groups.find((g) => g.classId === session.classId)) || groups[0];

        if (primaryGroup && primaryGroup.students.length > 0) {
          const mapped: ClassRemarkStudent[] = primaryGroup.students.map((st) => ({
            student_id: st.studentId,
            student_name: st.studentName,
            roll_no: st.rollNo,
            remark: null,
          }));
          setRemarksClassName(primaryGroup.className || detectedClassName || '');
          setRemarksStudents(mapped);
          if (res.ok && !res.is_head) {
            setRemarksFallbackUsed(true);
          }
          const nextDrafts: Record<string, string> = {};
          mapped.forEach((s) => {
            nextDrafts[s.student_id] = '';
          });
          setRemarksDrafts(nextDrafts);
          return;
        }

        if (!res.ok) {
          setRemarksStudents([]);
        } else {
          setRemarksClassName(res.class_name || detectedClassName || '');
          setRemarksStudents(res.students);
          setRemarksFallbackUsed(!res.is_head);
        }
      } catch {
        if (!mountedRef.current) return;
        setRemarksError('Could not load monthly remarks. Please try again.');
      } finally {
        if (mountedRef.current) {
          setLoadingRemarks(false);
        }
      }
    },
    [session.teacherId, session.classId, pin, studentGroups, detectedClassName]
  );

  useEffect(() => {
    void (async () => {
      const groups = await loadStudents();
      await loadRemarks(selectedMonth, groups);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.teacherId]);

  const handleRefresh = async () => {
    const groups = await loadStudents();
    await loadRemarks(selectedMonth, groups);
  };

  const handleMonthChange = (month: string) => {
    if (month === selectedMonth) return;
    setSelectedMonth(month);
    void loadRemarks(month, studentGroups);
  };

  const handleSaveRemark = async (studentId: string) => {
    if (savingId) return;
    const trimmed = String(remarksDrafts[studentId] ?? '').trim();
    setSavingId(studentId);
    setErrorMap((prev) => {
      const next = { ...prev };
      delete next[studentId];
      return next;
    });
    setSavedMap((prev) => {
      const next = { ...prev };
      delete next[studentId];
      return next;
    });

    try {
      const res = await saveStudentRemark(
        session.teacherId,
        pin,
        studentId,
        selectedMonth,
        trimmed
      );
      if (!mountedRef.current) return;
      if (res.ok) {
        setRemarksStudents((prev) =>
          prev.map((s) =>
            s.student_id === studentId ? { ...s, remark: trimmed || null } : s
          )
        );
        setRemarksDrafts((prev) => ({ ...prev, [studentId]: trimmed }));
        setSavedMap((prev) => ({ ...prev, [studentId]: true }));
      } else {
        setErrorMap((prev) => ({
          ...prev,
          [studentId]: res.error || 'Could not save remark. Please try again.',
        }));
      }
    } catch {
      if (!mountedRef.current) return;
      setErrorMap((prev) => ({
        ...prev,
        [studentId]: 'Could not save remark. Please try again.',
      }));
    } finally {
      if (mountedRef.current) {
        setSavingId(null);
      }
    }
  };

  const displayClassName =
    studentGroups[0]?.className || remarksClassName || detectedClassName || 'My Head Class';

  return (
    <div className="flex-1 p-5 pb-8 overflow-y-auto space-y-4">
      {/* Header & Refresh */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider flex items-center gap-1.5">
            <GraduationCap className="w-3.5 h-3.5 text-[#C9A227] shrink-0" />
            <span>Head Teacher</span>
          </span>
          <h2 className="text-lg font-bold text-[#1D0410] dark:text-white truncate">
            {displayClassName}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={loadingStudents || loadingRemarks}
          aria-label="Refresh head class"
          className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 flex items-center justify-center hover:bg-neutral-200 dark:hover:bg-[#262626] transition-colors shrink-0"
        >
          <RefreshCw
            className={`w-4 h-4 ${loadingStudents || loadingRemarks ? 'animate-spin' : ''}`}
          />
        </button>
      </div>

      {/* View Switcher */}
      <div className="flex items-center p-1 bg-neutral-100 dark:bg-[#1A1A1A] rounded-xl border border-neutral-200 dark:border-neutral-800">
        <button
          type="button"
          onClick={() => setView('attendance')}
          className={`flex-1 min-h-[40px] text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
            view === 'attendance'
              ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] shadow-sm'
              : 'text-neutral-500 hover:text-[#1D0410] dark:text-neutral-400 dark:hover:text-white'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>Attendance</span>
        </button>
        <button
          type="button"
          onClick={() => setView('remarks')}
          className={`flex-1 min-h-[40px] text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
            view === 'remarks'
              ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] shadow-sm'
              : 'text-neutral-500 hover:text-[#1D0410] dark:text-neutral-400 dark:hover:text-white'
          }`}
        >
          <ClipboardEdit className="w-3.5 h-3.5 shrink-0" />
          <span>Monthly Remarks</span>
        </button>
      </div>

      {/* Attendance View */}
      {view === 'attendance' && (
        <div className="space-y-3">
          {!schoolFunctions.student_attendance && (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-300">
              Student attendance is currently turned off in School Settings.
            </div>
          )}
          <StudentAttendanceSection
            teacherId={session.teacherId}
            schoolTimezone={session.schoolTimezone}
            pin={pin}
            studentGroups={studentGroups}
            markingOpen={markingOpen}
            windowStart={windowStart}
            windowEnd={windowEnd}
            loading={loadingStudents}
            error={studentsError}
            onReloadStudents={async () => {
              await loadStudents();
            }}
          />
        </div>
      )}

      {/* Monthly Remarks View */}
      {view === 'remarks' && (
        <div className="space-y-3">
          <div className="flex items-center p-1 bg-neutral-100 dark:bg-[#1A1A1A] rounded-xl border border-neutral-200 dark:border-neutral-800">
            <button
              type="button"
              onClick={() => handleMonthChange(currentMonth)}
              className={`flex-1 min-h-[36px] text-xs font-semibold rounded-lg transition-all ${
                selectedMonth === currentMonth
                  ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] shadow-sm'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              {formatMonthYearLabel(currentMonth)}
            </button>
            <button
              type="button"
              onClick={() => handleMonthChange(previousMonth)}
              className={`flex-1 min-h-[36px] text-xs font-semibold rounded-lg transition-all ${
                selectedMonth === previousMonth
                  ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] shadow-sm'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              {formatMonthYearLabel(previousMonth)}
            </button>
          </div>

          {remarksFallbackUsed && !loadingRemarks && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-[#1A1A1A] border border-amber-200 dark:border-neutral-700 text-xs text-amber-900 dark:text-amber-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span>
                The server RPC <span className="font-mono">get_my_class_remarks</span> did not return head status for this teacher. Showing class roster so you can enter remarks; saving depends on server permission in <span className="font-mono">save_student_remark</span>.
              </span>
            </div>
          )}

          {loadingRemarks && (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
              <span>Loading students and remarks...</span>
            </div>
          )}

          {!loadingRemarks && remarksError && (
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{remarksError}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadRemarks(selectedMonth, studentGroups)}
                className="shrink-0 min-h-[32px] px-2.5 rounded-lg bg-neutral-100 dark:bg-[#262626] hover:bg-neutral-200 dark:hover:bg-neutral-700 text-[11px] font-semibold text-[#1D0410] dark:text-white transition-colors"
              >
                Retry
              </button>
            </div>
          )}

          {!loadingRemarks && !remarksError && remarksStudents.length === 0 && (
            <div className="text-center py-6 px-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800">
              <Users className="w-7 h-7 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400 leading-relaxed">
                No students returned for your head class yet. Check that this teacher is assigned as head teacher in the Dashboard.
              </p>
            </div>
          )}

          {!loadingRemarks && remarksStudents.length > 0 && (
            <div className="space-y-3">
              {remarksStudents.map((st) => {
                const draft = remarksDrafts[st.student_id] ?? '';
                const isSaving = savingId === st.student_id;
                const isSaved = savedMap[st.student_id] === true;
                const saveErr = errorMap[st.student_id];

                return (
                  <div
                    key={st.student_id}
                    className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-baseline gap-2">
                        {st.roll_no && (
                          <span className="text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400 shrink-0">
                            {st.roll_no}
                          </span>
                        )}
                        <span className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                          {st.student_name}
                        </span>
                      </div>
                      {isSaved && (
                        <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 shrink-0">
                          <Check className="w-3.5 h-3.5" />
                          Saved
                        </span>
                      )}
                    </div>

                    <textarea
                      value={draft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRemarksDrafts((prev) => ({ ...prev, [st.student_id]: val }));
                        setSavedMap((prev) => {
                          if (!prev[st.student_id]) return prev;
                          const next = { ...prev };
                          delete next[st.student_id];
                          return next;
                        });
                        setErrorMap((prev) => {
                          if (!prev[st.student_id]) return prev;
                          const next = { ...prev };
                          delete next[st.student_id];
                          return next;
                        });
                      }}
                      rows={2}
                      placeholder={`Write ${formatMonthYearLabel(selectedMonth)} remark...`}
                      className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0A0A0A] px-3 py-2 text-xs text-[#1D0410] dark:text-white placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#1D0410]/20 dark:focus:ring-white/20 resize-none"
                    />

                    {saveErr && (
                      <div className="text-[11px] text-rose-600 dark:text-rose-400 flex items-start gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{saveErr}</span>
                      </div>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => void handleSaveRemark(st.student_id)}
                        className="min-h-[38px] px-4 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] text-xs font-semibold disabled:opacity-50 transition-colors"
                      >
                        {isSaving ? 'Saving...' : 'Save Remark'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
