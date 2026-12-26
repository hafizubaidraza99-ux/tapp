import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Receipt,
  RefreshCw,
  CheckCircle2,
  X,
  Search,
  Send,
  Share2,
  Undo2,
  Loader2,
} from 'lucide-react';
import {
  FeePaymentMethod,
  HeadClassFeeSection,
  HeadClassItem,
  HeadFeeChallan,
  HeadFeeChallanDesign,
  HeadFeeSummary,
  HeadSession,
} from '../../types';
import {
  generateHeadChallans,
  getHeadClasses,
  getHeadFees,
  markHeadFeePaid,
  peekHeadClassesCache,
  peekHeadFeesCache,
  undoHeadFeePaid,
} from '../../services/headService';
import { HeadFeeDesignPanel } from './HeadFeeDesignPanel';
import {
  formatMoney,
  getTodayIso,
  HeadConfirmDialog,
  HeadEmptyState,
  HeadErrorState,
  HeadLoadingState,
  ToastMessage,
} from './HeadUI';

interface HeadFeesTabProps {
  session: HeadSession;
  onToast: (type: ToastMessage['type'], text: string) => void;
}

const PAYMENT_METHODS: { value: FeePaymentMethod; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank', label: 'Bank' },
  { value: 'jazzcash', label: 'JazzCash' },
  { value: 'easypaisa', label: 'Easypaisa' },
];

function paymentMethodLabel(method?: string | null): string {
  if (!method) return '';
  const match = PAYMENT_METHODS.find((m) => m.value === method.toLowerCase());
  return match ? match.label : method;
}

function feeStatusClass(status: HeadFeeChallan['status']): string {
  switch (status) {
    case 'paid':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300';
    case 'parent_done':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300';
    case 'overdue':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300';
    case 'carried_forward':
      return 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300';
    default:
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300';
  }
}

function feeStatusLabel(status: HeadFeeChallan['status']): string {
  if (status === 'parent_done') return 'Parent Done';
  if (status === 'carried_forward') return 'Carried Forward';
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function challanTotal(c: HeadFeeChallan): number {
  return c.total ?? c.amount;
}

export const HeadFeesTab: React.FC<HeadFeesTabProps> = ({
  session,
  onToast,
}) => {
  const initialMonth = new Date().toISOString().slice(0, 7);
  const initialFees = peekHeadFeesCache(session, { month: initialMonth });
  const initialClasses = peekHeadClassesCache(session);

  const [summary, setSummary] = useState<HeadFeeSummary | null>(initialFees?.summary || null);
  const [challans, setChallans] = useState<HeadFeeChallan[]>(initialFees?.challans || []);
  const [classes, setClasses] = useState<HeadClassItem[]>(initialClasses || []);
  const [feeSections, setFeeSections] = useState<HeadClassFeeSection[] | undefined>(
    initialFees?.fee_sections
  );
  const [challanDesign, setChallanDesign] = useState<HeadFeeChallanDesign | undefined>(
    initialFees?.design
  );
  const [loading, setLoading] = useState<boolean>(!initialFees);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [notDeployed, setNotDeployed] = useState<boolean>(false);

  const [month, setMonth] = useState<string>(initialMonth);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [classFilter, setClassFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Generate challans
  const [confirmGenerate, setConfirmGenerate] = useState<boolean>(false);
  const [generating, setGenerating] = useState<boolean>(false);

  // Detail & payment states
  const [selected, setSelected] = useState<HeadFeeChallan | null>(null);
  const [paidMethod, setPaidMethod] = useState<FeePaymentMethod>('cash');
  const [paidAmount, setPaidAmount] = useState<string>('');
  const [paidDate, setPaidDate] = useState<string>(getTodayIso());
  const [paidNote, setPaidNote] = useState<string>('');
  const [confirmPaidOpen, setConfirmPaidOpen] = useState<boolean>(false);
  const [markingPaid, setMarkingPaid] = useState<boolean>(false);

  // Undo paid
  const [confirmUndoOpen, setConfirmUndoOpen] = useState<boolean>(false);
  const [undoing, setUndoing] = useState<boolean>(false);

  const loadFees = useCallback(
    async (manual = false) => {
      const filters = {
        ...(month ? { month } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(classFilter ? { class_id: classFilter } : {}),
      };
      const cached = peekHeadFeesCache(session, filters);
      if (manual) {
        setRefreshing(true);
      } else if (cached) {
        setSummary(cached.summary);
        setChallans(cached.challans);
        if (cached.fee_sections) setFeeSections(cached.fee_sections);
        if (cached.design) setChallanDesign(cached.design);
        setLoading(false);
      } else {
        setLoading(true);
      }
      setError(null);
      setNotDeployed(false);

      const force = manual;
      const [fRes, cRes] = await Promise.all([
        getHeadFees(session, filters, { force }),
        getHeadClasses(session, { force }),
      ]);

      if (fRes.ok && fRes.data) {
        setSummary(fRes.data.summary);
        setChallans(fRes.data.challans);
        if (fRes.data.fee_sections) setFeeSections(fRes.data.fee_sections);
        if (fRes.data.design) setChallanDesign(fRes.data.design);
      } else if (!cached || manual) {
        setSummary(null);
        setChallans([]);
        setNotDeployed(Boolean(fRes.notDeployed));
        setError(fRes.error || 'Could not load fee records.');
      }

      if (cRes.ok && cRes.data) {
        setClasses(cRes.data);
      }

      setLoading(false);
      setRefreshing(false);
    },
    [session, month, statusFilter, classFilter]
  );

  useEffect(() => {
    void loadFees(false);
  }, [loadFees]);

  const filteredChallans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return challans;
    return challans.filter((c) => {
      return (
        c.student_name.toLowerCase().includes(q) ||
        c.challan_no.toLowerCase().includes(q) ||
        c.class_name.toLowerCase().includes(q)
      );
    });
  }, [challans, searchQuery]);

  const summaryStats = useMemo(() => {
    if (!summary) return null;
    const total =
      summary.total_amount ??
      challans.reduce((sum, c) => sum + challanTotal(c), 0);
    const waiting =
      summary.waiting_confirmation ??
      challans
        .filter((c) => c.status === 'parent_done')
        .reduce((sum, c) => sum + challanTotal(c), 0);
    return {
      total,
      collected: summary.collected,
      waiting,
      pending: summary.pending,
    };
  }, [summary, challans]);

  const openDetail = (c: HeadFeeChallan) => {
    setSelected(c);
    setPaidAmount(String(challanTotal(c) || 0));
    setPaidDate(getTodayIso());
    setPaidMethod('cash');
    setPaidNote('');
    setConfirmPaidOpen(false);
    setConfirmUndoOpen(false);
  };

  const handleGenerateChallans = async () => {
    if (generating) return;
    setGenerating(true);
    const res = await generateHeadChallans(session, month);
    setGenerating(false);
    setConfirmGenerate(false);

    if (res.ok && res.data) {
      const skippedText =
        res.data.skipped_count && res.data.skipped_count > 0
          ? ` (${res.data.skipped_count} already existed)`
          : '';
      onToast(
        'success',
        `Generated ${res.data.created_count} challan(s) for ${month}${skippedText}.`
      );
      void loadFees(true);
    } else {
      onToast(
        'error',
        res.notDeployed
          ? 'Challan generation endpoint is not deployed on server yet.'
          : res.error || 'Could not generate challans.'
      );
    }
  };

  const handleMarkPaid = async () => {
    if (!selected || markingPaid) return;
    const numericAmount = Number(paidAmount);
    setMarkingPaid(true);
    const res = await markHeadFeePaid(session, {
      challan_id: selected.id,
      paid_amount:
        Number.isFinite(numericAmount) && numericAmount > 0
          ? numericAmount
          : challanTotal(selected),
      paid_at: paidDate || getTodayIso(),
      paid_method: paidMethod,
      ...(paidNote.trim() ? { note: paidNote.trim() } : {}),
    });
    setMarkingPaid(false);
    setConfirmPaidOpen(false);

    if (res.ok) {
      onToast(
        'success',
        `${selected.student_name}'s fee marked as Paid (${paymentMethodLabel(paidMethod)}).`
      );
      setSelected(null);
      void loadFees(true);
    } else {
      onToast(
        'error',
        res.notDeployed
          ? 'Mark paid endpoint is not deployed on server yet.'
          : res.error || 'Could not mark fee as paid.'
      );
    }
  };

  const handleUndoPaid = async () => {
    if (!selected || undoing) return;
    setUndoing(true);
    const res = await undoHeadFeePaid(session, selected.id);
    setUndoing(false);
    setConfirmUndoOpen(false);

    if (res.ok) {
      onToast('success', `Payment undone for ${selected.student_name}.`);
      setSelected(null);
      void loadFees(true);
    } else {
      onToast(
        'error',
        res.notDeployed
          ? 'Undo payment endpoint is not deployed on server yet.'
          : res.error || 'Could not undo payment.'
      );
    }
  };

  const handleShareChallan = async (c: HeadFeeChallan) => {
    const lines: string[] = [
      c.school_name || session.schoolName || 'School',
      c.title || 'Monthly Fee Challan',
      `Student: ${c.student_name}`,
      c.class_name ? `Class: ${c.class_name}` : '',
      c.challan_no ? `Challan #: ${c.challan_no}` : '',
      c.month ? `Month: ${c.month}` : '',
      c.due_day ? `Due Day: ${c.due_day}` : '',
      ...c.extra_fields.map((f) => `${f.label}: ${f.value}`),
      '',
      ...(c.sections?.map((s) => `${s.name}: Rs ${formatMoney(Number(s.amount))}`) ?? []),
      c.previous_dues > 0 ? `Previous dues: Rs ${formatMoney(c.previous_dues)}` : '',
      `Total: Rs ${formatMoney(challanTotal(c))}`,
      `Status: ${feeStatusLabel(c.status)}`,
      c.payment_line ? `Payment: ${c.payment_line}` : '',
      c.note ? `Note: ${c.note}` : '',
    ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));

    const text = lines.join('\n').trim();
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: c.title || 'Fee Challan', text });
        return;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        onToast('success', 'Challan details copied to clipboard.');
        return;
      }
    } catch {
      // fall through
    }
    onToast('error', 'Could not share or copy challan text.');
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3.5">
      {/* Collapsible Fee Sections + Challan Design & Live Preview */}
      <HeadFeeDesignPanel
        session={session}
        classes={classes}
        previewMonth={month}
        initialSections={feeSections}
        initialDesign={challanDesign}
        onToast={onToast}
        onSectionsSaved={() => void loadFees(true)}
      />

      {/* Month & Generate */}
      <div className="grid grid-cols-2 gap-2">
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          aria-label="Fee month"
          className="min-h-[42px] h-10 px-3 rounded-xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white border border-neutral-300 dark:border-neutral-700 text-xs font-semibold"
        />
        <button
          type="button"
          onClick={() => setConfirmGenerate(true)}
          disabled={!month || generating}
          className="min-h-[42px] h-10 px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          {generating ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <Send className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="truncate">Generate &amp; Send</span>
        </button>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-2 gap-2">
        <select
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
          aria-label="Filter by class"
          className="min-h-[42px] h-10 px-3 rounded-xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white border border-neutral-300 dark:border-neutral-700 text-xs font-semibold"
        >
          <option value="">All Classes</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="flex-1 min-w-0 min-h-[42px] h-10 px-3 rounded-xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white border border-neutral-300 dark:border-neutral-700 text-xs font-semibold"
          >
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="parent_done">Parent Done</option>
            <option value="paid">Paid</option>
            <option value="overdue">Overdue</option>
          </select>
          <button
            type="button"
            onClick={() => void loadFees(true)}
            disabled={loading || refreshing}
            aria-label="Refresh fees"
            className="w-10 h-10 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] flex items-center justify-center shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search by student name, challan number, or class..."
          className="w-full min-h-[42px] pl-9 pr-3 rounded-xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white border border-neutral-300 dark:border-neutral-700 text-xs"
        />
      </div>

      {loading ? (
        <HeadLoadingState label="Loading fee records..." />
      ) : error ? (
        <HeadErrorState
          message={error}
          notDeployed={notDeployed}
          onRetry={() => void loadFees(true)}
        />
      ) : (
        <>
          {summaryStats && (
            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800">
                <p className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400">
                  Total
                </p>
                <p className="text-sm font-bold font-mono tabular-nums text-[#1D0410] dark:text-white mt-0.5">
                  Rs {formatMoney(summaryStats.total)}
                </p>
              </div>
              <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                <p className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-200">
                  Collected
                </p>
                <p className="text-sm font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300 mt-0.5">
                  Rs {formatMoney(summaryStats.collected)}
                </p>
              </div>
              <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                <p className="text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                  Waiting Confirmation
                </p>
                <p className="text-sm font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300 mt-0.5">
                  Rs {formatMoney(summaryStats.waiting)}
                </p>
              </div>
              <div className="p-3 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800">
                <p className="text-[10px] font-semibold text-sky-800 dark:text-sky-200">
                  Pending
                </p>
                <p className="text-sm font-bold font-mono tabular-nums text-sky-700 dark:text-sky-300 mt-0.5">
                  Rs {formatMoney(summaryStats.pending)}
                </p>
              </div>
            </div>
          )}

          {filteredChallans.length === 0 ? (
            <HeadEmptyState
              icon={Receipt}
              title="No challans found"
              subtitle={
                searchQuery.trim()
                  ? 'No challans match your search.'
                  : 'Try changing the month, class, or status filter.'
              }
            />
          ) : (
            <div className="space-y-2.5">
              {filteredChallans.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => openDetail(c)}
                  className="w-full p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm text-left flex items-center justify-between gap-3 active:scale-[0.99]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                      {c.student_name}
                    </p>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                      {[c.class_name, c.month, c.challan_no].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <p className="text-sm font-bold font-mono tabular-nums text-[#1D0410] dark:text-white">
                      Rs {formatMoney(challanTotal(c))}
                    </p>
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${feeStatusClass(
                        c.status
                      )}`}
                    >
                      {feeStatusLabel(c.status)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {/* Challan Detail Sheet */}
      {selected && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-3.5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#1D0410] dark:text-white truncate">
                  {selected.student_name}
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {[selected.class_name, selected.month, selected.challan_no]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleShareChallan(selected)}
                  aria-label="Share challan"
                  className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-[#C9A227] flex items-center justify-center"
                >
                  <Share2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={markingPaid || undoing}
                  onClick={() => setSelected(null)}
                  aria-label="Close"
                  className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 space-y-1.5 text-xs">
              {selected.sections?.map((sec, idx) => (
                <div key={`${sec.name}-${idx}`} className="flex justify-between gap-2">
                  <span className="text-neutral-600 dark:text-neutral-300">{sec.name}</span>
                  <span className="font-mono font-semibold text-[#1D0410] dark:text-white">
                    Rs {formatMoney(Number(sec.amount))}
                  </span>
                </div>
              ))}
              {selected.previous_dues > 0 && (
                <div className="flex justify-between gap-2 text-amber-700 dark:text-amber-300 font-medium">
                  <span>Previous dues</span>
                  <span className="font-mono">Rs {formatMoney(selected.previous_dues)}</span>
                </div>
              )}
              <div className="pt-1.5 border-t border-neutral-200 dark:border-neutral-800 flex justify-between gap-2 text-sm font-bold text-[#1D0410] dark:text-white">
                <span>Total</span>
                <span className="font-mono">Rs {formatMoney(challanTotal(selected))}</span>
              </div>
            </div>

            {selected.extra_fields.length > 0 && (
              <div className="space-y-1 text-xs px-1">
                {selected.extra_fields.map((f, idx) => (
                  <div key={`${f.label}-${idx}`} className="flex justify-between gap-2">
                    <span className="text-neutral-500 dark:text-neutral-400">{f.label}</span>
                    <span className="font-semibold text-[#1D0410] dark:text-white text-right">
                      {f.value}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {selected.payment_line && (
              <p className="text-[11px] px-2.5 py-2 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] text-neutral-600 dark:text-neutral-300">
                <span className="font-semibold">Payment: </span>
                {selected.payment_line}
              </p>
            )}

            {selected.note && (
              <p className="text-[11px] px-1 text-neutral-500 dark:text-neutral-400 leading-relaxed">
                {selected.note}
              </p>
            )}

            {selected.status === 'paid' ? (
              <div className="space-y-2.5">
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span className="leading-snug">
                    Paid
                    {selected.paid_amount ? ` Rs ${formatMoney(selected.paid_amount)}` : ''}
                    {selected.paid_method ? ` via ${paymentMethodLabel(selected.paid_method)}` : ''}
                    {selected.paid_at ? ` on ${selected.paid_at.slice(0, 10)}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={undoing}
                  onClick={() => setConfirmUndoOpen(true)}
                  className="w-full min-h-[44px] rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Undo2 className="w-4 h-4" />
                  <span>Undo Payment</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3 pt-1">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                    Payment Method
                  </label>
                  <select
                    value={paidMethod}
                    onChange={(e) => setPaidMethod(e.target.value as FeePaymentMethod)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-[#1D0410] dark:text-white"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmPaidOpen(true)}
                  className="w-full min-h-[46px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Confirm Paid</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Confirm Paid Modal with editable method, amount, date, and note */}
      {confirmPaidOpen && selected && (
        <div className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-4">
            <div className="space-y-1">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                Confirm payment
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Verify payment details for {selected.student_name} ({selected.month}).
              </p>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                  Payment Method
                </label>
                <select
                  value={paidMethod}
                  onChange={(e) => setPaidMethod(e.target.value as FeePaymentMethod)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-[#1D0410] dark:text-white"
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                    Paid Amount (Rs)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-mono text-[#1D0410] dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                    Paid Date
                  </label>
                  <input
                    type="date"
                    value={paidDate}
                    onChange={(e) => setPaidDate(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                  Note (optional)
                </label>
                <input
                  type="text"
                  value={paidNote}
                  onChange={(e) => setPaidNote(e.target.value)}
                  placeholder="Receipt ref or remark"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
                />
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={markingPaid}
                onClick={() => setConfirmPaidOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={markingPaid}
                onClick={() => void handleMarkPaid()}
                className="flex-1 min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {markingPaid && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{markingPaid ? 'Saving...' : 'Mark Paid'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <HeadConfirmDialog
        open={confirmGenerate}
        title="Generate & send challans?"
        description={`Create monthly fee challans for ${month} based on each class's saved fee sections? Existing challans for ${month} will not be duplicated.`}
        confirmLabel="Generate & Send"
        loading={generating}
        onConfirm={() => void handleGenerateChallans()}
        onCancel={() => setConfirmGenerate(false)}
      />

      <HeadConfirmDialog
        open={confirmUndoOpen && Boolean(selected)}
        title="Undo payment?"
        description={`Revert ${selected?.student_name || 'this student'}'s challan (${selected?.month || ''}) back to unpaid?`}
        confirmLabel="Undo Payment"
        danger
        loading={undoing}
        onConfirm={() => void handleUndoPaid()}
        onCancel={() => setConfirmUndoOpen(false)}
      />
    </div>
  );
};
