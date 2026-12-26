import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ArrowLeft, RefreshCw, AlertCircle, FileText, Check, CheckCircle2, Users } from 'lucide-react';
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

  // Bulk remark state ("Same remark for selected students")
  const [bulkRemark, setBulkRemark] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkApplying, setBulkApplying] = useState<boolean>(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [bulkResult, setBulkResult] = useState<{
    type: 'success' | 'partial' | 'error';
    message: string;
    failedNames?: string[];
  } | null>(null);
  const [pendingOverwrite, setPendingOverwrite] = useState<ClassRemarkStudent[] | null>(null);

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
      setBulkRemark('');
      setSelectedIds([]);
      setBulkApplying(false);
      setBulkProgress(null);
      setBulkResult(null);
      setPendingOverwrite(null);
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
    if (monthVal === selectedMonth || bulkApplying) return;
    setStudents([]);
    setDrafts({});
    setSavedMap({});
    setErrorMap({});
    setError(null);
    setSelectedIds([]);
    setBulkRemark('');
    setBulkResult(null);
    setPendingOverwrite(null);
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

  const selectedStudents = students.filter((s) => selectedIds.includes(s.student_id));
  const trimmedBulkRemark = bulkRemark.trim();
  const canApplyBulk =
    !loading &&
    !error &&
    !bulkApplying &&
    savingId === null &&
    selectedStudents.length > 0 &&
    trimmedBulkRemark.length > 0;

  const handleToggleStudentSelection = (studentId: string) => {
    if (bulkApplying) return;
    setBulkResult(null);
    setSelectedIds((prev) =>
      prev.includes(studentId)
        ? prev.filter((id) => id !== studentId)
        : [...prev, studentId]
    );
  };

  const handleSelectAllStudents = () => {
    if (bulkApplying) return;
    setBulkResult(null);
    setSelectedIds(students.map((s) => s.student_id));
  };

  const handleClearSelectedStudents = () => {
    if (bulkApplying) return;
    setSelectedIds([]);
    setBulkResult(null);
  };

  const executeBulkApply = async (targets: ClassRemarkStudent[], remarkText: string) => {
    setPendingOverwrite(null);
    setBulkApplying(true);
    setBulkResult(null);
    setBulkProgress({ done: 0, total: targets.length });

    const succeededIds = new Set<string>();
    const failedEntries: { name: string; id: string; reason: string }[] = [];

    try {
      for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        try {
          const res = await withRpcTimeout(
            saveStudentRemark(teacherId, pin, target.student_id, selectedMonth, remarkText),
            'save_student_remark'
          );
          if (res.ok) {
            succeededIds.add(target.student_id);
          } else {
            failedEntries.push({
              id: target.student_id,
              name: target.student_name,
              reason: res.error || 'Could not save.',
            });
          }
        } catch (err: any) {
          failedEntries.push({
            id: target.student_id,
            name: target.student_name,
            reason: err?.message || 'Could not save.',
          });
        }
        if (mountedRef.current) {
          setBulkProgress({ done: i + 1, total: targets.length });
        }
      }

      if (!mountedRef.current) return;

      // Immediately update local students, drafts, and saved indicators for succeeded rows only
      const updatedStudents = students.map((s) =>
        succeededIds.has(s.student_id)
          ? { ...s, remark: remarkText.length > 0 ? remarkText : null }
          : s
      );
      setStudents(updatedStudents);

      if (succeededIds.size > 0) {
        setDrafts((prev) => {
          const next = { ...prev };
          succeededIds.forEach((id) => {
            next[id] = remarkText;
          });
          return next;
        });
        setSavedMap((prev) => {
          const next = { ...prev };
          succeededIds.forEach((id) => {
            next[id] = true;
          });
          return next;
        });
        onRemarksUpdatedRef.current?.(selectedMonth, updatedStudents);
      }

      if (failedEntries.length > 0) {
        setErrorMap((prev) => {
          const next = { ...prev };
          failedEntries.forEach((f) => {
            next[f.id] = f.reason;
          });
          return next;
        });
      }

      // Report exact outcome
      if (failedEntries.length === 0) {
        const count = succeededIds.size;
        setBulkResult({
          type: 'success',
          message: `Applied remark to ${count} ${count === 1 ? 'student' : 'students'}.`,
        });
        setSelectedIds([]);
      } else if (succeededIds.size === 0) {
        setBulkResult({
          type: 'error',
          message: `Could not apply remark to ${failedEntries.length} ${
            failedEntries.length === 1 ? 'student' : 'students'
          }. Please try again.`,
          failedNames: failedEntries.map((f) => f.name),
        });
        setSelectedIds(failedEntries.map((f) => f.id));
      } else {
        setBulkResult({
          type: 'partial',
          message: `Applied to ${succeededIds.size} ${
            succeededIds.size === 1 ? 'student' : 'students'
          }. Failed for ${failedEntries.length}:`,
          failedNames: failedEntries.map((f) => `${f.name} (${f.reason})`),
        });
        setSelectedIds(failedEntries.map((f) => f.id));
      }

      // Silently refresh from backend so counts and saved remarks stay accurate without closing
      const refreshReqId = ++reqIdRef.current;
      try {
        const fresh = await withRpcTimeout(
          getMyClassRemarks(teacherId, pin, selectedMonth),
          'get_my_class_remarks'
        );
        if (mountedRef.current && refreshReqId === reqIdRef.current && fresh.ok) {
          setClassName(fresh.class_name || '');
          setStudents(fresh.students);
          setDrafts(buildDraftMap(fresh.students));
          onRemarksUpdatedRef.current?.(selectedMonth, fresh.students);
        }
      } catch {
        // Keep the updated local state if background refresh fails
      }
    } finally {
      if (mountedRef.current) {
        setBulkApplying(false);
        setBulkProgress(null);
      }
    }
  };

  const handleApplyBulkClick = () => {
    if (!canApplyBulk) return;
    setBulkResult(null);

    const willOverwrite = selectedStudents.filter((s) =>
      Boolean(s.remark && s.remark.trim().length > 0)
    );
    if (willOverwrite.length > 0) {
      setPendingOverwrite(willOverwrite);
      return;
    }

    void executeBulkApply(selectedStudents, trimmedBulkRemark);
  };

  const doneCount = students.filter(
    (s) => Boolean(s.remark && s.remark.trim().length > 0)
  ).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-[420px] h-full sm:h-[840px] bg-white dark:bg-[#0A0A0A] sm:rounded-3xl border border-[#FFFFFF] shadow-2xl flex flex-col overflow-hidden">
        {/* Top Header */}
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
        <div className="shrink-0 px-4 py-3 bg-white dark:bg-[#1A1A1A] border-b border-neutral-200 dark:border-neutral-800 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleSelectMonth(previousMonth)}
              disabled={bulkApplying}
              className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold transition-colors disabled:opacity-60 ${
                selectedMonth === previousMonth
                  ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] shadow-sm'
                  : 'bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800'
              }`}
            >
              {formatMonthYearLabel(previousMonth)}
            </button>
            <button
              type="button"
              onClick={() => handleSelectMonth(currentMonth)}
              disabled={bulkApplying}
              className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold transition-colors disabled:opacity-60 ${
                selectedMonth === currentMonth
                  ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] shadow-sm'
                  : 'bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800'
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
        <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3 bg-white dark:bg-[#0A0A0A]">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <RefreshCw className="w-6 h-6 text-[#1D0410] dark:text-white animate-spin mb-2.5" />
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Loading student reports...
              </p>
            </div>
          ) : error ? (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 space-y-3">
              <div className="flex items-start gap-2 text-xs text-neutral-800 dark:text-neutral-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => loadMonthRemarks(selectedMonth)}
                className="min-h-[44px] px-4 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold"
              >
                Retry
              </button>
            </div>
          ) : students.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800">
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                No students in this class.
              </p>
            </div>
          ) : (
            <>
              {/* Bulk Remark Section: Same remark for selected students */}
              <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-[#C9A227] shrink-0" />
                      <h3 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                        Same remark for selected students
                      </h3>
                    </div>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                      {formatMonthYearLabel(selectedMonth)}
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-[#1D0410] dark:text-[#C9A227] whitespace-nowrap shrink-0 tabular-nums">
                    {selectedStudents.length} selected
                  </span>
                </div>

                {/* Multiline Bulk Remark Textarea */}
                <textarea
                  rows={3}
                  value={bulkRemark}
                  onChange={(e) => {
                    setBulkRemark(e.target.value);
                    if (bulkResult) setBulkResult(null);
                  }}
                  disabled={bulkApplying}
                  placeholder="Write remark lines to apply to all ticked students..."
                  className="w-full p-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white resize-y disabled:opacity-60"
                />

                {/* Select All / Clear Controls */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                    Choose students
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSelectAllStudents}
                      disabled={bulkApplying || selectedIds.length === students.length}
                      className="min-h-[34px] px-2.5 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-[#1D0410] dark:text-white disabled:opacity-50"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={handleClearSelectedStudents}
                      disabled={bulkApplying || selectedIds.length === 0}
                      className="min-h-[34px] px-2.5 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-300 disabled:opacity-50"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {/* Checkbox List */}
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800 overflow-hidden bg-neutral-50/70 dark:bg-[#111111]/60">
                  {students.map((student) => {
                    const checked = selectedIds.includes(student.student_id);
                    const hasExisting = Boolean(student.remark && student.remark.trim().length > 0);
                    return (
                      <label
                        key={`bulk-${student.student_id}`}
                        className={`flex items-center justify-between gap-3 px-3 py-2.5 min-h-[44px] cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#1D0410]/5 dark:bg-white/10'
                            : 'hover:bg-neutral-100/80 dark:hover:bg-white/5'
                        } ${bulkApplying ? 'opacity-60 pointer-events-none' : ''}`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={bulkApplying}
                            onChange={() => handleToggleStudentSelection(student.student_id)}
                            className="sr-only"
                          />
                          <span
                            aria-hidden="true"
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                              checked
                                ? 'bg-[#1D0410] border-[#1D0410] text-white dark:bg-white dark:border-white dark:text-[#0A0A0A]'
                                : 'bg-white dark:bg-[#1A1A1A] border-neutral-400 dark:border-neutral-600'
                            }`}
                          >
                            {checked && <Check className="w-3.5 h-3.5 stroke-[2.6]" />}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#1D0410] dark:text-white truncate">
                              {student.student_name}
                            </p>
                            {student.roll_no && (
                              <p className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                                Roll #{student.roll_no}
                              </p>
                            )}
                          </div>
                        </div>

                        <span
                          className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                            hasExisting
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-neutral-500 dark:text-neutral-400'
                          }`}
                        >
                          {hasExisting ? 'Has remark' : 'No remark'}
                        </span>
                      </label>
                    );
                  })}
                </div>

                {/* Live Selected Names Preview */}
                {selectedStudents.length > 0 && (
                  <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed bg-neutral-100 dark:bg-[#0A0A0A] px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800">
                    <span className="font-semibold text-[#1D0410] dark:text-white">
                      Will apply to:
                    </span>{' '}
                    {selectedStudents.map((s) => s.student_name).join(', ')}
                  </p>
                )}

                {/* Result Banner (success / partial / error) */}
                {bulkResult && (
                  <div
                    className={`p-3 rounded-xl border text-xs space-y-1 ${
                      bulkResult.type === 'success'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300'
                        : bulkResult.type === 'partial'
                          ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-200'
                          : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200'
                    }`}
                  >
                    <div className="flex items-start gap-2 font-semibold">
                      {bulkResult.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <span>{bulkResult.message}</span>
                    </div>
                    {bulkResult.failedNames && bulkResult.failedNames.length > 0 && (
                      <ul className="list-disc pl-6 space-y-0.5 font-normal">
                        {bulkResult.failedNames.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Apply Button */}
                <button
                  type="button"
                  onClick={handleApplyBulkClick}
                  disabled={!canApplyBulk}
                  className="w-full min-h-[46px] px-4 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98] disabled:opacity-50"
                >
                  {bulkApplying ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                      <span>
                        Applying
                        {bulkProgress ? ` (${bulkProgress.done}/${bulkProgress.total})` : '...'}
                      </span>
                    </>
                  ) : (
                    <span>Apply to selected</span>
                  )}
                </button>
              </div>

              {/* Individual Per-Student Remarks Heading */}
              <div className="pt-1 px-1">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  Individual student remarks
                </h3>
              </div>

              {/* Existing Individual Per-Student Cards */}
              {students.map((student) => {
                const isSavingThis = savingId === student.student_id;
                const isSaved = Boolean(savedMap[student.student_id]);
                const studentErr = errorMap[student.student_id];

                return (
                  <div
                    key={student.student_id}
                    className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-2.5"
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
                      disabled={bulkApplying}
                      placeholder="Write 1-2 lines about this student..."
                      className="w-full p-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white resize-y disabled:opacity-60"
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
                        disabled={savingId !== null || bulkApplying}
                        className="min-h-[44px] px-4 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold shrink-0 transition-all active:scale-[0.98] disabled:opacity-50"
                      >
                        {isSavingThis ? 'Saving...' : 'Save'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>

      {/* Overwrite Confirmation Modal */}
      {pendingOverwrite && pendingOverwrite.length > 0 && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl border border-[#FFFFFF] space-y-4">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto sm:hidden" />

            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                  Overwrite existing remarks?
                </h3>
              </div>
              <p className="text-sm text-neutral-700 dark:text-neutral-200 leading-relaxed">
                {pendingOverwrite.length}{' '}
                {pendingOverwrite.length === 1
                  ? 'selected student already has a remark'
                  : 'selected students already have remarks'}{' '}
                for {formatMonthYearLabel(selectedMonth)}:
              </p>
              <p className="text-xs font-semibold text-[#1D0410] dark:text-white bg-neutral-100 dark:bg-[#0A0A0A] px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800">
                {pendingOverwrite.map((s) => s.student_name).join(', ')}
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Confirming will replace {pendingOverwrite.length === 1 ? 'their remark' : 'their remarks'} with the text you wrote above.
              </p>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingOverwrite(null)}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeBulkApply(selectedStudents, trimmedBulkRemark)}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold"
              >
                Overwrite &amp; Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
