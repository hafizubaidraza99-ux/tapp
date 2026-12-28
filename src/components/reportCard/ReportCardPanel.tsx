import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Loader2,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { HeadSession, StudentReportCard } from '../../types';
import {
  clampReportCardPercent,
  formatPercentScore,
  getHeadStudentReportCards,
  getParentReportCards,
  getTeacherStudentReportCards,
  isReportCardDirty,
  isReportCardUnchangedSinceSend,
  parseReportCardPeriod,
  saveStudentReportCard,
  sendStudentReportCard,
  sortReportCardsNewestFirst,
} from '../../services/reportCardService';
import {
  formatAnnouncementDateTime,
  formatMonthYearLabel,
  getPreviousMonthStr,
  getTodayDateString,
  normalizeMonthKey,
} from '../../utils/dateUtils';

export type ReportCardPanelMode = 'teacher' | 'head' | 'parent';

export interface ReportCardPanelProps {
  mode: ReportCardPanelMode;
  studentId: string;
  studentName: string;
  className?: string;
  rollNo?: string | null;
  schoolTimezone?: string;
  // Teacher mode auth
  teacherId?: string;
  teacherPin?: string;
  // Parent mode auth (optional if preloaded cards are supplied)
  parentId?: string;
  parentPin?: string;
  preloadedCards?: StudentReportCard[];
  preloadedLoading?: boolean;
  preloadedError?: string | null;
  onRetryPreloaded?: () => void;
  // Head mode auth (read-only)
  headSession?: HeadSession;
  // Optional navigation/callbacks
  onBack?: () => void;
  onCardsChanged?: (cards: StudentReportCard[]) => void;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '';
  return formatAnnouncementDateTime(iso);
}

function getPerformanceBarColor(percent: number): string {
  if (percent >= 80) return 'bg-emerald-500';
  if (percent >= 50) return 'bg-[#C9A227]';
  return 'bg-rose-500';
}

export const ReportCardPanel: React.FC<ReportCardPanelProps> = ({
  mode,
  studentId,
  studentName,
  className,
  rollNo,
  schoolTimezone = 'UTC',
  teacherId,
  teacherPin,
  parentId,
  parentPin,
  preloadedCards,
  preloadedLoading = false,
  preloadedError = null,
  onRetryPreloaded,
  headSession,
  onBack,
  onCardsChanged,
}) => {
  const defaultMonth =
    normalizeMonthKey(getTodayDateString(schoolTimezone)) ||
    getTodayDateString(schoolTimezone).slice(0, 7);
  const previousMonth = getPreviousMonthStr(defaultMonth);

  const [cards, setCards] = useState<StudentReportCard[]>(() =>
    preloadedCards ? sortReportCardsNewestFirst(preloadedCards) : []
  );
  const [loading, setLoading] = useState<boolean>(
    preloadedCards !== undefined ? preloadedLoading : true
  );
  const [loadError, setLoadError] = useState<string | null>(preloadedError);

  // Teacher editor state
  const [selectedPeriod, setSelectedPeriod] = useState<string>(defaultMonth);
  const [percent, setPercent] = useState<number>(70);
  const [percentInput, setPercentInput] = useState<string>('70');
  const [remarks, setRemarks] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [sending, setSending] = useState<boolean>(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [sendSuccess, setSendSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const sendLockRef = useRef(false);
  const cardsRef = useRef<StudentReportCard[]>(cards);
  cardsRef.current = cards;
  const onCardsChangedRef = useRef(onCardsChanged);
  onCardsChangedRef.current = onCardsChanged;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Sync external preloaded cards for Parent home integration
  useEffect(() => {
    if (preloadedCards === undefined) return;
    setCards(sortReportCardsNewestFirst(preloadedCards));
    setLoading(preloadedLoading);
    setLoadError(preloadedError);
  }, [preloadedCards, preloadedLoading, preloadedError]);

  const applyCardToEditor = useCallback((card: StudentReportCard | null) => {
    const nextPercent = card ? clampReportCardPercent(card.performance_percent) : 70;
    const nextRemarks = card ? card.remarks || '' : '';
    setPercent(nextPercent);
    setPercentInput(String(nextPercent));
    setRemarks(nextRemarks);
    setSaveSuccess(null);
    setSendSuccess(null);
    setActionError(null);
  }, []);

  const loadCards = useCallback(
    async (force = false) => {
      if (preloadedCards !== undefined) {
        onRetryPreloaded?.();
        return;
      }
      if (!studentId) {
        setCards([]);
        setLoading(false);
        return;
      }

      setLoading(true);
      setLoadError(null);
      try {
        let res;
        if (mode === 'teacher') {
          res = await getTeacherStudentReportCards(teacherId || '', teacherPin || '', studentId, {
            force,
          });
        } else if (mode === 'head') {
          if (!headSession) {
            setLoadError('Your session expired. Please sign in again.');
            setLoading(false);
            return;
          }
          res = await getHeadStudentReportCards(headSession, studentId, { force });
        } else {
          res = await getParentReportCards(parentId || '', parentPin || '', studentId, undefined, {
            force,
          });
        }

        if (!mountedRef.current) return;
        if (!res.ok) {
          setLoadError(res.error || 'Could not load report cards. Please try again.');
          setCards([]);
        } else {
          const sorted = sortReportCardsNewestFirst(res.report_cards);
          setCards(sorted);
          onCardsChangedRef.current?.(sorted);
        }
      } catch {
        if (!mountedRef.current) return;
        setLoadError('Could not load report cards. Please try again.');
      } finally {
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    },
    [
      mode,
      studentId,
      teacherId,
      teacherPin,
      parentId,
      parentPin,
      headSession,
      preloadedCards,
      onRetryPreloaded,
    ]
  );

  // Load whenever student changes
  useEffect(() => {
    setSelectedPeriod(defaultMonth);
    setSaveSuccess(null);
    setSendSuccess(null);
    setActionError(null);
    if (preloadedCards === undefined) {
      void loadCards(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId, mode]);

  // Keep teacher editor inputs synced when selectedPeriod or loaded cards change
  const activeCard = cards.find((c) => c.period_key === selectedPeriod) || null;
  const lastSyncedKeyRef = useRef<string>('');
  useEffect(() => {
    if (mode !== 'teacher') return;
    if (loading) return;
    const syncKey = `${studentId}|${selectedPeriod}|${activeCard?.id || 'none'}|${activeCard?.updated_at || ''}|${activeCard?.sent_at || ''}`;
    if (lastSyncedKeyRef.current === syncKey) return;
    lastSyncedKeyRef.current = syncKey;
    applyCardToEditor(activeCard);
  }, [mode, loading, studentId, selectedPeriod, activeCard, applyCardToEditor]);

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = clampReportCardPercent(e.target.value);
    setPercent(next);
    setPercentInput(String(next));
    setSaveSuccess(null);
    setSendSuccess(null);
    setActionError(null);
  };

  const handleNumberInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw === '') {
      setPercentInput('');
      setSaveSuccess(null);
      setSendSuccess(null);
      setActionError(null);
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const clamped = clampReportCardPercent(parsed);
    setPercent(clamped);
    setPercentInput(String(clamped));
    setSaveSuccess(null);
    setSendSuccess(null);
    setActionError(null);
  };

  const handleNumberInputBlur = () => {
    const clamped = clampReportCardPercent(percentInput === '' ? 0 : percentInput);
    setPercent(clamped);
    setPercentInput(String(clamped));
  };

  const upsertLocalCard = (saved: StudentReportCard): StudentReportCard[] => {
    const prev = cardsRef.current;
    const exists = prev.some(
      (c) => c.id === saved.id || c.period_key === saved.period_key
    );
    const next = sortReportCardsNewestFirst(
      exists
        ? prev.map((c) =>
            c.id === saved.id || c.period_key === saved.period_key ? saved : c
          )
        : [saved, ...prev]
    );
    cardsRef.current = next;
    setCards(next);
    onCardsChangedRef.current?.(next);
    return next;
  };

  const handlePeriodChange = (periodKey: string) => {
    const norm = normalizeMonthKey(periodKey);
    if (!norm || norm === selectedPeriod) return;
    lastSyncedKeyRef.current = '';
    setSelectedPeriod(norm);
    const existing = cards.find((c) => c.period_key === norm) || null;
    applyCardToEditor(existing);
  };

  const isDirty = isReportCardDirty(activeCard, percent, remarks);
  const unchangedAlreadySent = isReportCardUnchangedSinceSend(activeCard, percent, remarks);
  const wasSentBefore = Boolean(activeCard?.sent_at);

  const performSave = async (): Promise<StudentReportCard | null> => {
    const parsedPeriod = parseReportCardPeriod(selectedPeriod);
    if (!parsedPeriod) {
      setActionError('Please choose a valid month.');
      return null;
    }

    const clampedPercent = clampReportCardPercent(percentInput === '' ? percent : percentInput);
    setPercent(clampedPercent);
    setPercentInput(String(clampedPercent));

    const res = await saveStudentReportCard({
      teacherId: teacherId || '',
      pin: teacherPin || '',
      studentId,
      month: parsedPeriod.month,
      year: parsedPeriod.year,
      performancePercent: clampedPercent,
      remarks: remarks.trim(),
    });

    if (!res.ok || !res.report_card) {
      setActionError(res.error || 'Could not save report card. Please try again.');
      return null;
    }

    lastSyncedKeyRef.current = `${studentId}|${selectedPeriod}|${res.report_card.id}|${res.report_card.updated_at || ''}|${res.report_card.sent_at || ''}`;
    upsertLocalCard(res.report_card);
    return res.report_card;
  };

  const handleSave = async () => {
    if (saving || sending) return;
    setSaving(true);
    setSaveSuccess(null);
    setSendSuccess(null);
    setActionError(null);
    try {
      const saved = await performSave();
      if (!mountedRef.current) return;
      if (saved) {
        setSaveSuccess(`Saved for ${formatMonthYearLabel(saved.period_key)}.`);
      }
    } catch {
      if (!mountedRef.current) return;
      setActionError('Could not save report card. Please try again.');
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  };

  const handleSendNow = async () => {
    if (saving || sending || sendLockRef.current || unchangedAlreadySent) return;
    sendLockRef.current = true;
    setSending(true);
    setSaveSuccess(null);
    setSendSuccess(null);
    setActionError(null);

    try {
      // Save first if unsaved or modified since last save
      let targetCard = activeCard;
      if (!targetCard || isDirty) {
        const saved = await performSave();
        if (!mountedRef.current || !saved) {
          return;
        }
        targetCard = saved;
      }

      const sendRes = await sendStudentReportCard({
        teacherId: teacherId || '',
        pin: teacherPin || '',
        studentId,
        reportCardId: targetCard.id,
      });

      if (!mountedRef.current) return;
      if (!sendRes.ok || !sendRes.report_card) {
        setActionError(sendRes.error || 'Could not send report card to parent. Please try again.');
        return;
      }

      lastSyncedKeyRef.current = `${studentId}|${selectedPeriod}|${sendRes.report_card.id}|${sendRes.report_card.updated_at || ''}|${sendRes.report_card.sent_at || ''}`;
      upsertLocalCard(sendRes.report_card);
      setSendSuccess(
        `Sent ${formatPercentScore(sendRes.report_card.performance_percent)} report card to parent.`
      );
    } catch {
      if (!mountedRef.current) return;
      setActionError('Could not send report card. Please try again.');
    } finally {
      sendLockRef.current = false;
      if (mountedRef.current) {
        setSending(false);
      }
    }
  };

  const visibleReadOnlyCards = mode === 'parent'
    ? cards.filter((c) => c.status === 'sent' && Boolean(c.sent_at))
    : cards;

  // =========================================================================
  // PARENT MODE (read-only: percentage + remarks ONLY)
  // =========================================================================
  if (mode === 'parent') {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ClipboardList className="w-4 h-4 text-[#C9A227] shrink-0" />
            <h3 className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
              Report Card
            </h3>
          </div>
          {onRetryPreloaded || preloadedCards === undefined ? (
            <button
              type="button"
              onClick={() => void loadCards(true)}
              disabled={loading}
              aria-label="Refresh report card"
              className="w-8 h-8 rounded-lg bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-600 dark:text-neutral-300 flex items-center justify-center shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          ) : null}
        </div>

        {loading && visibleReadOnlyCards.length === 0 ? (
          <div className="p-5 text-center text-xs text-neutral-500 dark:text-neutral-400 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>Loading report card...</span>
          </div>
        ) : loadError ? (
          <div className="p-4 flex items-start justify-between gap-3 text-xs text-neutral-800 dark:text-neutral-200">
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span className="leading-snug">{loadError}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadCards(true)}
              className="shrink-0 min-h-[32px] px-2.5 rounded-lg bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-[11px] font-semibold"
            >
              Retry
            </button>
          </div>
        ) : visibleReadOnlyCards.length === 0 ? (
          <div className="p-5 text-center space-y-1">
            <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
              No report card has been sent for {studentName} yet.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {visibleReadOnlyCards.map((card) => {
              const safePct = clampReportCardPercent(card.performance_percent);
              return (
                <div key={card.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                        {formatMonthYearLabel(card.period_key)}
                      </p>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                        {card.student_name || studentName}
                        {card.teacher_name ? ` · ${card.teacher_name}` : ''}
                      </p>
                    </div>
                    <span className="text-lg font-bold font-mono tabular-nums text-[#1D0410] dark:text-[#C9A227] shrink-0">
                      {formatPercentScore(safePct)}
                    </span>
                  </div>

                  <div className="h-2 w-full rounded-full bg-neutral-100 dark:bg-[#0A0A0A] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${getPerformanceBarColor(safePct)}`}
                      style={{ width: `${safePct}%` }}
                    />
                  </div>

                  {card.remarks && card.remarks.trim().length > 0 && (
                    <p className="text-xs text-neutral-700 dark:text-neutral-200 leading-relaxed whitespace-pre-line bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-xl p-3">
                      {card.remarks}
                    </p>
                  )}

                  {card.sent_at && (
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      Sent {formatShortDate(card.sent_at)}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // HEAD / PRINCIPAL MODE (read-only)
  // =========================================================================
  if (mode === 'head') {
    return (
      <div className="space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Back"
                className="w-9 h-9 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white flex items-center justify-center shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                {studentName}
                {rollNo ? (
                  <span className="text-xs font-mono font-medium text-neutral-500 ml-1.5">
                    #{rollNo}
                  </span>
                ) : null}
              </h3>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                {className ? `${className} · ` : ''}Report Cards (Read-Only)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadCards(true)}
            disabled={loading}
            aria-label="Refresh report cards"
            className="w-9 h-9 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 text-[#1D0410] dark:text-white flex items-center justify-center shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {loading ? (
          <div className="py-10 text-center text-xs text-neutral-500 dark:text-neutral-400 flex flex-col items-center gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-[#1D0410] dark:text-white" />
            <span>Loading report cards...</span>
          </div>
        ) : loadError ? (
          <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 space-y-2.5 text-xs">
            <div className="flex items-start gap-2 text-neutral-800 dark:text-neutral-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span className="leading-snug">{loadError}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadCards(true)}
              className="min-h-[36px] px-3.5 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        ) : visibleReadOnlyCards.length === 0 ? (
          <div className="py-8 px-4 text-center rounded-2xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 space-y-1.5">
            <ClipboardList className="w-7 h-7 text-neutral-400 mx-auto stroke-[1.5]" />
            <p className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
              No report cards saved yet for {studentName}.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleReadOnlyCards.map((card) => {
              const safePct = clampReportCardPercent(card.performance_percent);
              const isSent = card.status === 'sent' && Boolean(card.sent_at);
              return (
                <div
                  key={card.id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 space-y-2.5 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#1D0410] dark:text-white">
                        {formatMonthYearLabel(card.period_key)}
                      </p>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                        {card.teacher_name ? `By ${card.teacher_name}` : 'Report Card'}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-lg font-bold font-mono tabular-nums text-[#1D0410] dark:text-[#C9A227] leading-none">
                        {formatPercentScore(safePct)}
                      </p>
                      <p
                        className={`text-[10px] font-bold uppercase tracking-wide mt-1 ${
                          isSent
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {isSent ? 'Sent' : 'Draft'}
                      </p>
                    </div>
                  </div>

                  <div className="h-2 w-full rounded-full bg-neutral-100 dark:bg-[#0A0A0A] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${getPerformanceBarColor(safePct)}`}
                      style={{ width: `${safePct}%` }}
                    />
                  </div>

                  {card.remarks && card.remarks.trim().length > 0 ? (
                    <p className="text-xs text-neutral-700 dark:text-neutral-200 leading-relaxed whitespace-pre-line bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-xl p-3">
                      {card.remarks}
                    </p>
                  ) : (
                    <p className="text-xs italic text-neutral-400">No remarks written.</p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                    {card.updated_at && <span>Saved {formatShortDate(card.updated_at)}</span>}
                    {card.sent_at && <span>Sent {formatShortDate(card.sent_at)}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // TEACHER MODE (per-student editor + history)
  // =========================================================================
  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to students"
              className="w-10 h-10 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-[#1D0410] dark:text-white flex items-center justify-center shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[#1D0410] dark:text-white truncate">
              {studentName}
              {rollNo ? (
                <span className="text-xs font-mono font-medium text-neutral-500 ml-1.5">
                  #{rollNo}
                </span>
              ) : null}
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
              {className ? `${className} · ` : ''}Report Card
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadCards(true)}
          disabled={loading || saving || sending}
          aria-label="Refresh report cards"
          className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 flex items-center justify-center shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Month Selector */}
      <div className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#1D0410] dark:text-white">
          <Calendar className="w-4 h-4 text-[#C9A227] shrink-0" />
          <span>Select Month</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 p-1 bg-neutral-100 dark:bg-[#0A0A0A] rounded-xl border border-neutral-200 dark:border-neutral-800">
          <button
            type="button"
            onClick={() => handlePeriodChange(defaultMonth)}
            className={`min-h-[36px] px-2 text-xs font-semibold rounded-lg transition-all truncate ${
              selectedPeriod === defaultMonth
                ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400'
            }`}
          >
            {formatMonthYearLabel(defaultMonth)}
          </button>
          <button
            type="button"
            onClick={() => handlePeriodChange(previousMonth)}
            className={`min-h-[36px] px-2 text-xs font-semibold rounded-lg transition-all truncate ${
              selectedPeriod === previousMonth
                ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400'
            }`}
          >
            {formatMonthYearLabel(previousMonth)}
          </button>
        </div>

        <input
          type="month"
          value={selectedPeriod}
          onChange={(e) => handlePeriodChange(e.target.value)}
          aria-label="Report card month"
          className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-[#1D0410] dark:text-white"
        />
      </div>

      {/* Load error banner (does not fake local persistence) */}
      {loadError && (
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-rose-300 dark:border-rose-800 text-xs text-neutral-800 dark:text-neutral-200 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span className="leading-snug">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadCards(true)}
            className="shrink-0 min-h-[32px] px-2.5 rounded-lg bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-[11px] font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {/* Editor Card */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              Overall Performance
            </p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              {formatMonthYearLabel(selectedPeriod)}
            </p>
          </div>
          <div className="text-right shrink-0">
            <p
              data-testid="report-card-score"
              className="text-2xl font-bold font-mono tabular-nums text-[#1D0410] dark:text-[#C9A227] leading-none"
            >
              {formatPercentScore(percent)}
            </p>
            <div className="mt-1.5 flex items-center justify-end gap-1 text-[11px] font-semibold">
              {unchangedAlreadySent ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Sent
                </span>
              ) : wasSentBefore ? (
                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                  <Clock className="w-3.5 h-3.5" />
                  Edited since sent
                </span>
              ) : activeCard ? (
                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                  <Clock className="w-3.5 h-3.5" />
                  Draft saved
                </span>
              ) : (
                <span className="text-neutral-500 dark:text-neutral-400">Not saved yet</span>
              )}
            </div>
          </div>
        </div>

        {/* Visual bar + synced Slider + Number Input */}
        <div className="space-y-3">
          <div className="h-2.5 w-full rounded-full bg-neutral-100 dark:bg-[#0A0A0A] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-150 ${getPerformanceBarColor(percent)}`}
              style={{ width: `${percent}%` }}
            />
          </div>

          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={percent}
              onChange={handleSliderChange}
              aria-label="Overall performance percentage slider"
              className="flex-1 accent-[#C9A227] h-2 cursor-pointer"
            />
            <div className="flex items-center gap-1 shrink-0">
              <input
                type="number"
                min={0}
                max={100}
                step={1}
                inputMode="numeric"
                value={percentInput}
                onChange={handleNumberInputChange}
                onBlur={handleNumberInputBlur}
                aria-label="Overall performance percentage number"
                className="w-16 min-h-[40px] px-2 text-center rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm font-bold font-mono tabular-nums text-[#1D0410] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C9A227]/40"
              />
              <span className="text-xs font-mono font-semibold text-neutral-500 dark:text-neutral-400">
                /100
              </span>
            </div>
          </div>
          <div className="flex justify-between text-[10px] font-mono text-neutral-400">
            <span>0</span>
            <span>50</span>
            <span>100</span>
          </div>
        </div>

        {/* Remarks box */}
        <div className="space-y-1.5">
          <label
            htmlFor={`rc-remarks-${studentId}`}
            className="block text-xs font-semibold text-[#1D0410] dark:text-white"
          >
            Remarks
          </label>
          <textarea
            id={`rc-remarks-${studentId}`}
            value={remarks}
            onChange={(e) => {
              setRemarks(e.target.value);
              setSaveSuccess(null);
              setSendSuccess(null);
              setActionError(null);
            }}
            rows={4}
            maxLength={4000}
            placeholder="Write remarks about this student's overall performance..."
            className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0A0A0A] px-3 py-2.5 text-sm text-[#1D0410] dark:text-white placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#1D0410]/20 dark:focus:ring-white/20 resize-none"
          />
          {activeCard?.sent_at && (
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              Last sent {formatShortDate(activeCard.sent_at)}
            </p>
          )}
        </div>

        {/* Status feedback */}
        {actionError && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
            <span className="leading-snug">{actionError}</span>
          </div>
        )}
        {saveSuccess && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{saveSuccess}</span>
          </div>
        )}
        {sendSuccess && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{sendSuccess}</span>
          </div>
        )}

        {/* Save & Send Now buttons */}
        <div className="flex gap-2.5 pt-1">
          <button
            type="button"
            disabled={saving || sending || loading}
            onClick={() => void handleSave()}
            className="flex-1 min-h-[46px] px-4 rounded-xl bg-white dark:bg-[#0A0A0A] hover:bg-neutral-50 dark:hover:bg-[#111111] text-[#1D0410] dark:text-white border border-neutral-300 dark:border-neutral-700 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 transition-all active:scale-[0.98]"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4" />
                <span>{activeCard ? 'Update Save' : 'Save'}</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={saving || sending || loading || unchangedAlreadySent}
            onClick={() => void handleSendNow()}
            className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 transition-all active:scale-[0.98]"
          >
            {sending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Sending...</span>
              </>
            ) : unchangedAlreadySent ? (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>Sent</span>
              </>
            ) : wasSentBefore ? (
              <>
                <Send className="w-3.5 h-3.5" />
                <span>Send Update</span>
              </>
            ) : (
              <>
                <Send className="w-3.5 h-3.5" />
                <span>Send Now</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Previous Reports List (newest first) */}
      <div className="space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
          Previous Reports
        </h4>

        {loading && cards.length === 0 ? (
          <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>Loading previous reports...</span>
          </div>
        ) : cards.length === 0 ? (
          <div className="p-5 text-center rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800">
            <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
              No report cards saved yet for {studentName}.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {cards.map((card) => {
              const isSelected = card.period_key === selectedPeriod;
              const isSent = card.status === 'sent' && Boolean(card.sent_at);
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => handlePeriodChange(card.period_key)}
                  className={`w-full text-left p-3.5 rounded-2xl border transition-all space-y-1.5 ${
                    isSelected
                      ? 'bg-[#1D0410]/5 dark:bg-white/5 border-[#C9A227]'
                      : 'bg-white dark:bg-[#1A1A1A] border-neutral-200 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                        {formatMonthYearLabel(card.period_key)}
                      </p>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                        {isSent
                          ? `Sent ${formatShortDate(card.sent_at)}`
                          : card.updated_at
                            ? `Saved ${formatShortDate(card.updated_at)}`
                            : 'Draft'}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-base font-bold font-mono tabular-nums text-[#1D0410] dark:text-[#C9A227] leading-none">
                        {formatPercentScore(card.performance_percent)}
                      </p>
                      <p
                        className={`text-[10px] font-bold uppercase tracking-wide mt-1 ${
                          isSent
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {isSent ? 'Sent' : 'Draft'}
                      </p>
                    </div>
                  </div>
                  {card.remarks && card.remarks.trim().length > 0 && (
                    <p className="text-xs text-neutral-600 dark:text-neutral-300 line-clamp-2 leading-relaxed">
                      {card.remarks}
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

interface ReportCardModalProps extends ReportCardPanelProps {
  open: boolean;
  onClose: () => void;
}

export const ReportCardModal: React.FC<ReportCardModalProps> = ({
  open,
  onClose,
  ...panelProps
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[75] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md max-h-[92vh] bg-white dark:bg-[#0A0A0A] rounded-t-3xl sm:rounded-3xl border border-[#FFFFFF] shadow-2xl flex flex-col overflow-hidden">
        <div className="shrink-0 px-4 py-3 bg-[#1D0410] dark:bg-[#111111] text-white border-b border-neutral-800/60 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ClipboardList className="w-4 h-4 text-[#C9A227] shrink-0" />
            <h2 className="text-sm font-bold truncate">
              {panelProps.mode === 'head'
                ? 'Student Report Card'
                : panelProps.mode === 'parent'
                  ? 'Report Card'
                  : 'Edit Report Card'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report card"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 pb-8">
          <ReportCardPanel {...panelProps} />
        </div>
      </div>
    </div>
  );
};
