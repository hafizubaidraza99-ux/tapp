import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ArrowLeft, RefreshCw, AlertCircle, FileText } from 'lucide-react';
import { ClassRemarkStudent, ClassRemarksResult } from '../../types';
import { getMyClassRemarks, saveStudentRemark } from '../../services/teacherService';
import { formatMonthYearLabel, getPreviousMonthStr } from '../../utils/dateUtils';

interface StudentReportsModalProps {
  teacherId: string;
  pin: string;
  currentMonth: string;
  initialData?: ClassRemarksResult | null;
  onClose: () => void;
  onRemarksUpdated?: (month: string, students: ClassRemarkStudent[]) => void;
}

const REMARKS_RPC_TIMEOUT_MS = 10000;

function withRpcTimeout<T>(
  promise: Promise<T>,
  rpcName: string,
  timeoutMs = REMARKS_RPC_TIMEOUT_MS
): Promise<T> {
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

function buildDraftMap(students: ClassRemarkStudent[]): Record<string, string> {
  const map: Record<string, string> = {};
  students.forEach((s) => {
    map[s.student_id] = s.remark || '';
  });
  return map;
}

export const StudentReportsModal: React.FC<StudentReportsModalProps> = ({
  teacherId,
  pin,
  currentMonth,
  initialData,
  onClose,
  onRemarksUpdated,
}) => {
  const previousMonth = getPreviousMonthStr(currentMonth);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [className, setClassName] = useState<string>(initialData?.class_name || '');
  const [students, setStudents] = useState<ClassRemarkStudent[]>(initialData?.students || []);
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    buildDraftMap(initialData?.students || [])
  );
  const [loading, setLoading] = useState<boolean>(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedMap, setSavedMap] = useState<Record<string, boolean>>({});
  const [errorMap, setErrorMap] = useState<Record<string, string>>({});

  const reqIdRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const onRemarksUpdatedRef = useRef(onRemarksUpdated);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    onRemarksUpdatedRef.current = onRemarksUpdated;
  }, [onRemarksUpdated]);

  // Reset modal state cleanly if account or currentMonth changes
  const prevTeacherIdRef = useRef<string>(teacherId);
  useEffect(() => {
    if (prevTeacherIdRef.current !== teacherId) {
      prevTeacherIdRef.current = teacherId;
      reqIdRef.current += 1;
      setSelectedMonth(currentMonth);
      setClassName('');
      setStudents([]);
      setDrafts({});
      setSavedMap({});
      setErrorMap({});
      setError(null);
      setSavingId(null);
      setLoading(true);
    }
  }, [teacherId, currentMonth]);

  const loadMonthRemarks = useCallback(
    async (monthToLoad: string) => {
      const reqId = ++reqIdRef.current;
      setLoading(true);
      setError(null);
      setSavedMap({});
      setErrorMap({});

      try {
        const res = await withRpcTimeout(
          getMyClassRemarks(teacherId, pin, monthToLoad),
          'get_my_class_remarks'
        );
        if (!mountedRef.current || reqId !== reqIdRef.current) return;

        if (!res.ok) {
          setError(
            res.error || 'Could not load student reports (get_my_class_remarks). Please try again.'
          );
          setStudents([]);
          setDrafts({});
        } else {
          setClassName(res.class_name || '');
          setStudents(res.students);
          setDrafts(buildDraftMap(res.students));
          onRemarksUpdatedRef.current?.(monthToLoad, res.students);
        }
      } catch (err: any) {
        if (!mountedRef.current || reqId !== reqIdRef.current) return;
        setError(
          err?.message ||
            'Could not load student reports (get_my_class_remarks). Please try again.'
        );
        setStudents([]);
        setDrafts({});
      } finally {
        if (mountedRef.current && reqId === reqIdRef.current) {
          setLoading(false);
        }
      }
    },
    [teacherId, pin]
  );

  useEffect(() => {
    void loadMonthRemarks(selectedMonth);
  }, [selectedMonth, loadMonthRemarks]);

  const handleSelectMonth = (monthVal: string) => {
    if (monthVal === selectedMonth) return;
    setStudents([]);
    setDrafts({});
    setSavedMap({});
    setErrorMap({});
    setError(null);
    setSelectedMonth(monthVal);
  };

  const handleDraftChange = (studentId: string, value: string) => {
    setDrafts((prev) => ({ ...prev, [studentId]: value }));
    setSavedMap((prev) => {
      if (!prev[studentId]) return prev;
      const next = { ...prev };
      delete next[studentId];
      return next;
    });
    setErrorMap((prev) => {
      if (!prev[studentId]) return prev;
      const next = { ...prev };
      delete next[studentId];
      return next;
    });
  };

  const handleSaveStudent = async (studentId: string) => {
    if (savingId) return;
    const rawDraft = drafts[studentId] ?? '';
    const trimmed = rawDraft.trim();

    setSavingId(studentId);
    setErrorMap((prev) => {
      const next = { ...prev };
      delete next[studentId];
      return next;
    });

    try {
      const res = await saveStudentRemark(teacherId, pin, studentId, selectedMonth, trimmed);
      if (res.ok) {
        const updatedStudents = students.map((s) =>
          s.student_id === studentId ? { ...s, remark: trimmed.length > 0 ? trimmed : null } : s
        );
        setStudents(updatedStudents);
        setDrafts((prev) => ({ ...prev, [studentId]: trimmed }));
        setSavedMap((prev) => ({ ...prev, [studentId]: true }));
        onRemarksUpdated?.(selectedMonth, updatedStudents);
      } else {
        setErrorMap((prev) => ({
          ...prev,
          [studentId]: res.error || 'Could not save. Please try again.',
        }));
      }
    } catch {
      setErrorMap((prev) => ({
        ...prev,
        [studentId]: 'Could not save. Please try again.',
      }));
    } finally {
      setSavingId(null);
    }
  };

  const doneCount = students.filter(
    (s) => Boolean(s.remark && s.remark.trim().length > 0)
  ).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-[420px] h-full sm:h-[840px] bg-white dark:bg-[#1D0410] sm:rounded-3xl border border-[#FFFFFF] shadow-2xl flex flex-col overflow-hidden">
        {/* Top Header */}
        <div className="shrink-0 px-4 py-3 bg-[#1D0410] text-white border-b border-neutral-800/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="w-11 h-11 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center shrink-0 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-base font-bold leading-tight truncate">
                Student Reports
              </h2>
              {className && (
                <p className="text-xs text-neutral-300 truncate mt-0.5">
                  {className}
                </p>
              )}
            </div>
          </div>
          <FileText className="w-5 h-5 text-[#C9A227] shrink-0" />
        </div>

        {/* Month Picker (Current month or 1 month back) */}
        <div className="shrink-0 px-4 py-3 bg-white dark:bg-[#2A0719] border-b border-neutral-200 dark:border-neutral-800 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleSelectMonth(previousMonth)}
              className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                selectedMonth === previousMonth
                  ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#1D0410] border border-[#FFFFFF] shadow-sm'
                  : 'bg-neutral-100 dark:bg-[#1D0410] text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800'
              }`}
            >
              {formatMonthYearLabel(previousMonth)}
            </button>
            <button
              type="button"
              onClick={() => handleSelectMonth(currentMonth)}
              className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                selectedMonth === currentMonth
                  ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#1D0410] border border-[#FFFFFF] shadow-sm'
                  : 'bg-neutral-100 dark:bg-[#1D0410] text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800'
              }`}
            >
              {formatMonthYearLabel(currentMonth)}
            </button>
          </div>

          {!loading && !error && students.length > 0 && (
            <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
              {doneCount} of {students.length} done
            </p>
          )}
        </div>

        {/* Scrollable Student List */}
        <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3 bg-white dark:bg-[#1D0410]">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <RefreshCw className="w-6 h-6 text-[#1D0410] dark:text-white animate-spin mb-2.5" />
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Loading student reports...
              </p>
            </div>
          ) : error ? (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#2A0719] border border-neutral-300 dark:border-neutral-700 space-y-3">
              <div className="flex items-start gap-2 text-xs text-neutral-800 dark:text-neutral-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => loadMonthRemarks(selectedMonth)}
                className="min-h-[44px] px-4 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#1D0410] border border-[#FFFFFF] text-xs font-semibold"
              >
                Retry
              </button>
            </div>
          ) : students.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-2xl bg-white dark:bg-[#2A0719] border border-neutral-200 dark:border-neutral-800">
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                No students in this class.
              </p>
            </div>
          ) : (
            students.map((student) => {
              const isSavingThis = savingId === student.student_id;
              const isSaved = Boolean(savedMap[student.student_id]);
              const studentErr = errorMap[student.student_id];

              return (
                <div
                  key={student.student_id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#2A0719] border border-[#FFFFFF] shadow-sm space-y-2.5"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                      {student.student_name}
                    </h3>
                    {student.roll_no && (
                      <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400 shrink-0">
                        Roll #{student.roll_no}
                      </span>
                    )}
                  </div>

                  <textarea
                    rows={2}
                    value={drafts[student.student_id] ?? ''}
                    onChange={(e) => handleDraftChange(student.student_id, e.target.value)}
                    placeholder="Write 1-2 lines about this student..."
                    className="w-full p-3 rounded-xl bg-neutral-50 dark:bg-[#1D0410] text-[#1D0410] dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white resize-y"
                  />

                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      {studentErr ? (
                        <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                          {studentErr}
                        </p>
                      ) : isSaved ? (
                        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          Saved ✓
                        </p>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSaveStudent(student.student_id)}
                      disabled={savingId !== null}
                      className="min-h-[44px] px-4 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#1D0410] border border-[#FFFFFF] text-xs font-semibold shrink-0 transition-all active:scale-[0.98] disabled:opacity-50"
                    >
                      {isSavingThis ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
