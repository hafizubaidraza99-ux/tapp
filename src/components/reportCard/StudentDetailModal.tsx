import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  GraduationCap,
  Phone,
  User,
  X,
} from 'lucide-react';
import { HeadSession, StudentAttendanceStatus } from '../../types';
import { ReportCardPanel } from './ReportCardPanel';

export type StudentDetailTab = 'details' | 'report_card';

export interface StudentDetailInfo {
  id: string;
  name: string;
  rollNo?: string | null;
  className?: string;
  attendanceStatus?: StudentAttendanceStatus | null;
  remark?: string | null;
  parentName?: string;
  parentPhone?: string;
  parentStatusLabel?: string;
  feeStatus?: string | null;
  isActive?: boolean;
}

export interface StudentDetailModalProps {
  open: boolean;
  mode: 'teacher' | 'head';
  student: StudentDetailInfo | null;
  schoolTimezone?: string;
  teacherId?: string;
  teacherPin?: string;
  headSession?: HeadSession;
  initialTab?: StudentDetailTab;
  onClose: () => void;
}

function formatAttendanceLabel(status: StudentAttendanceStatus | null | undefined): string {
  if (!status) return 'Not marked today';
  if (status === 'present') return 'Present';
  if (status === 'absent') return 'Absent';
  if (status === 'late') return 'Late';
  if (status === 'leave') return 'Leave';
  return status;
}

function attendanceStatusClass(status: StudentAttendanceStatus | null | undefined): string {
  if (status === 'present') {
    return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
  }
  if (status === 'absent') {
    return 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800';
  }
  if (status === 'late') {
    return 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800';
  }
  if (status === 'leave') {
    return 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800';
  }
  return 'bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800';
}

export const StudentDetailModal: React.FC<StudentDetailModalProps> = ({
  open,
  mode,
  student,
  schoolTimezone = 'UTC',
  teacherId,
  teacherPin,
  headSession,
  initialTab = 'details',
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<StudentDetailTab>(initialTab);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, student?.id, initialTab]);

  if (!open || !student) return null;

  return (
    <div className="fixed inset-0 z-[75] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md max-h-[92vh] h-[90vh] sm:h-auto bg-white dark:bg-[#0A0A0A] rounded-t-3xl sm:rounded-3xl border border-[#FFFFFF] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-4 py-3 bg-[#1D0410] dark:bg-[#111111] text-white border-b border-neutral-800/60 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 text-[#C9A227] flex items-center justify-center shrink-0">
              <GraduationCap className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">
                {student.name}
                {student.rollNo ? (
                  <span className="text-xs font-mono font-medium text-neutral-300 ml-1.5">
                    #{student.rollNo}
                  </span>
                ) : null}
              </h2>
              <p className="text-[11px] text-neutral-300 truncate">
                {student.className ? `${student.className} · ` : ''}Student Detail
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close student detail"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Clearly labelled section switcher inside Student Detail */}
        <div className="shrink-0 px-4 py-2.5 bg-white dark:bg-[#1A1A1A] border-b border-neutral-200 dark:border-neutral-800">
          <div
            role="tablist"
            aria-label="Student detail sections"
            className="grid grid-cols-2 gap-1 p-1 bg-neutral-100 dark:bg-[#0A0A0A] rounded-xl border border-neutral-200 dark:border-neutral-800"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'details'}
              onClick={() => setActiveTab('details')}
              className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                activeTab === 'details'
                  ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#1D0410] dark:hover:text-white'
              }`}
            >
              <User className="w-3.5 h-3.5 shrink-0" />
              <span>Details</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'report_card'}
              onClick={() => setActiveTab('report_card')}
              className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                activeTab === 'report_card'
                  ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#1D0410] dark:hover:text-white'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5 shrink-0" />
              <span>Report Card</span>
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 pb-8">
          {activeTab === 'details' ? (
            <div className="space-y-3.5">
              <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Student
                    </p>
                    <p className="text-base font-bold text-[#1D0410] dark:text-white truncate mt-0.5">
                      {student.name}
                    </p>
                  </div>
                  {student.isActive === false && (
                    <span className="px-2 py-0.5 rounded-full bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 text-[10px] font-bold shrink-0">
                      Archived
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-neutral-100 dark:border-neutral-800 text-xs">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Class
                    </p>
                    <p className="font-semibold text-[#1D0410] dark:text-white mt-0.5">
                      {student.className || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Roll Number
                    </p>
                    <p className="font-mono font-semibold text-[#1D0410] dark:text-white mt-0.5">
                      {student.rollNo ? `#${student.rollNo}` : '—'}
                    </p>
                  </div>
                </div>
              </div>

              {mode === 'teacher' && (
                <>
                  <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Today&apos;s Attendance
                    </p>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold ${attendanceStatusClass(
                        student.attendanceStatus
                      )}`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{formatAttendanceLabel(student.attendanceStatus)}</span>
                    </span>
                  </div>

                  {student.remark !== undefined && (
                    <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                        Monthly Remark
                      </p>
                      <p className="text-xs text-neutral-700 dark:text-neutral-200 leading-relaxed whitespace-pre-line">
                        {student.remark && student.remark.trim().length > 0
                          ? student.remark
                          : 'No monthly remark saved yet.'}
                      </p>
                    </div>
                  )}
                </>
              )}

              {mode === 'head' && (
                <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                    Parent &amp; Fee Status
                  </p>
                  {(student.parentName || student.parentPhone) && (
                    <div className="flex items-center gap-2 text-xs text-[#1D0410] dark:text-white">
                      <Phone className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                      <span className="truncate">
                        {[student.parentName, student.parentPhone].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                    {student.parentStatusLabel && (
                      <span className="px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800">
                        {student.parentStatusLabel}
                      </span>
                    )}
                    {student.feeStatus && (
                      <span className="px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800 capitalize">
                        Fee: {student.feeStatus.replace('_', ' ')}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setActiveTab('report_card')}
                className="w-full min-h-[48px] px-4 rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98]"
              >
                <ClipboardList className="w-4 h-4 text-[#C9A227]" />
                <span>
                  {mode === 'teacher' ? 'Open Report Card' : 'View Report Card'}
                </span>
              </button>
            </div>
          ) : (
            <ReportCardPanel
              key={`${mode}:${student.id}`}
              mode={mode}
              studentId={student.id}
              studentName={student.name}
              className={student.className}
              rollNo={student.rollNo ?? null}
              schoolTimezone={schoolTimezone}
              teacherId={teacherId}
              teacherPin={teacherPin}
              headSession={headSession}
            />
          )}
        </div>
      </div>
    </div>
  );
};
