import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Plus,
  Trash2,
  Save,
  Layers,
  Palette,
  Eye,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  FeeChallanExtraField,
  HeadClassFeeSection,
  HeadClassItem,
  HeadFeeChallanDesign,
  HeadSession,
} from '../../types';
import {
  DEFAULT_CHALLAN_DESIGN,
  getHeadChallanDesign,
  getHeadFeeSections,
  saveHeadFeeSections,
  updateHeadChallanDesign,
} from '../../services/headService';
import {
  formatMoney,
  HeadConfirmDialog,
  HeadErrorState,
  ToastMessage,
} from './HeadUI';

interface HeadFeeDesignPanelProps {
  session: HeadSession;
  classes: HeadClassItem[];
  previewMonth: string;
  initialSections?: HeadClassFeeSection[];
  initialDesign?: HeadFeeChallanDesign;
  onToast: (type: ToastMessage['type'], text: string) => void;
  onSectionsSaved?: () => void;
}

interface EditableSectionRow {
  key: string;
  name: string;
  amount: string;
}

function makeKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const HeadFeeDesignPanel: React.FC<HeadFeeDesignPanelProps> = ({
  session,
  classes,
  previewMonth,
  initialSections,
  initialDesign,
  onToast,
  onSectionsSaved,
}) => {
  // Collapsible card states
  const [sectionsOpen, setSectionsOpen] = useState<boolean>(false);
  const [designOpen, setDesignOpen] = useState<boolean>(false);

  // ================================
  // 1) FEE SECTIONS STATE
  // ================================
  const [allSections, setAllSections] = useState<HeadClassFeeSection[]>(initialSections ?? []);
  const [sectionsLoading, setSectionsLoading] = useState<boolean>(false);
  const [sectionsLoaded, setSectionsLoaded] = useState<boolean>(Boolean(initialSections));
  const [sectionsError, setSectionsError] = useState<string | null>(null);
  const [sectionsNotDeployed, setSectionsNotDeployed] = useState<boolean>(false);
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [rowsByClass, setRowsByClass] = useState<Record<string, EditableSectionRow[]>>({});
  const [savingSections, setSavingSections] = useState<boolean>(false);
  const [confirmRemoveRow, setConfirmRemoveRow] = useState<{
    key: string;
    label: string;
  } | null>(null);

  // ================================
  // 2) CHALLAN DESIGN STATE (Single source of truth for editor + live preview)
  // ================================
  const [design, setDesign] = useState<HeadFeeChallanDesign>(
    initialDesign ? { ...initialDesign } : { ...DEFAULT_CHALLAN_DESIGN }
  );
  const [designLoading, setDesignLoading] = useState<boolean>(false);
  const [designLoaded, setDesignLoaded] = useState<boolean>(Boolean(initialDesign));
  const [designError, setDesignError] = useState<string | null>(null);
  const [designNotDeployed, setDesignNotDeployed] = useState<boolean>(false);
  const [savingDesign, setSavingDesign] = useState<boolean>(false);
  const [confirmRemoveExtra, setConfirmRemoveExtra] = useState<{
    index: number;
    label: string;
  } | null>(null);

  // Hydrate initial props if parent loads them via head_get_fees
  useEffect(() => {
    if (initialSections && !sectionsLoaded) {
      setAllSections(initialSections);
      setSectionsLoaded(true);
    }
  }, [initialSections, sectionsLoaded]);

  useEffect(() => {
    if (initialDesign && !designLoaded) {
      setDesign({
        ...initialDesign,
        fee_challan_extra_fields: initialDesign.fee_challan_extra_fields.map((f) => ({ ...f })),
      });
      setDesignLoaded(true);
    }
  }, [initialDesign, designLoaded]);

  // Select first class by default
  useEffect(() => {
    if (!selectedClassId && classes.length > 0) {
      setSelectedClassId(classes[0].id);
    }
  }, [classes, selectedClassId]);

  const hydrateRowsFromSections = useCallback((list: HeadClassFeeSection[]) => {
    const grouped: Record<string, EditableSectionRow[]> = {};
    list.forEach((sec) => {
      if (!sec.class_id) return;
      if (!grouped[sec.class_id]) grouped[sec.class_id] = [];
      grouped[sec.class_id].push({
        key: sec.id || makeKey('sec'),
        name: sec.name,
        amount: String(sec.amount),
      });
    });
    setRowsByClass(grouped);
  }, []);

  useEffect(() => {
    if (allSections.length > 0) {
      hydrateRowsFromSections(allSections);
    }
  }, [allSections, hydrateRowsFromSections]);

  const loadFeeSections = useCallback(async () => {
    setSectionsLoading(true);
    setSectionsError(null);
    setSectionsNotDeployed(false);
    const res = await getHeadFeeSections(session);
    if (res.ok && res.data) {
      setAllSections(res.data);
      hydrateRowsFromSections(res.data);
      setSectionsLoaded(true);
    } else {
      setSectionsNotDeployed(Boolean(res.notDeployed));
      setSectionsError(res.error || 'Could not load fee sections.');
    }
    setSectionsLoading(false);
  }, [session, hydrateRowsFromSections]);

  const loadChallanDesign = useCallback(async () => {
    setDesignLoading(true);
    setDesignError(null);
    setDesignNotDeployed(false);
    const res = await getHeadChallanDesign(session);
    if (res.ok && res.data) {
      setDesign({
        ...res.data,
        fee_challan_extra_fields: res.data.fee_challan_extra_fields.map((f) => ({ ...f })),
      });
      setDesignLoaded(true);
    } else {
      setDesignNotDeployed(Boolean(res.notDeployed));
      setDesignError(res.error || 'Could not load challan design.');
    }
    setDesignLoading(false);
  }, [session]);

  useEffect(() => {
    if (sectionsOpen && !sectionsLoaded && !sectionsLoading) {
      void loadFeeSections();
    }
  }, [sectionsOpen, sectionsLoaded, sectionsLoading, loadFeeSections]);

  useEffect(() => {
    if (designOpen && !designLoaded && !designLoading) {
      void loadChallanDesign();
    }
  }, [designOpen, designLoaded, designLoading, loadChallanDesign]);

  const currentRows: EditableSectionRow[] = useMemo(() => {
    if (!selectedClassId) return [];
    return rowsByClass[selectedClassId] ?? [];
  }, [rowsByClass, selectedClassId]);

  const currentClassTotal = useMemo(() => {
    return currentRows.reduce((sum, r) => {
      const n = Number(r.amount);
      return sum + (Number.isFinite(n) && n > 0 ? n : 0);
    }, 0);
  }, [currentRows]);

  const classTotalsMap = useMemo(() => {
    const totals: Record<string, number> = {};
    Object.entries(rowsByClass).forEach(([cid, rows]) => {
      totals[cid] = rows.reduce((sum, r) => {
        const n = Number(r.amount);
        return sum + (Number.isFinite(n) && n > 0 ? n : 0);
      }, 0);
    });
    return totals;
  }, [rowsByClass]);

  const selectedClassName = useMemo(() => {
    return classes.find((c) => c.id === selectedClassId)?.name || 'Selected Class';
  }, [classes, selectedClassId]);

  const addSectionRow = () => {
    if (!selectedClassId) return;
    setRowsByClass((prev) => ({
      ...prev,
      [selectedClassId]: [
        ...(prev[selectedClassId] ?? []),
        { key: makeKey('sec'), name: '', amount: '0' },
      ],
    }));
  };

  const updateSectionRow = (key: string, field: 'name' | 'amount', value: string) => {
    if (!selectedClassId) return;
    setRowsByClass((prev) => ({
      ...prev,
      [selectedClassId]: (prev[selectedClassId] ?? []).map((row) =>
        row.key === key ? { ...row, [field]: value } : row
      ),
    }));
  };

  const confirmDeleteSectionRow = () => {
    if (!confirmRemoveRow || !selectedClassId) return;
    const targetKey = confirmRemoveRow.key;
    setRowsByClass((prev) => ({
      ...prev,
      [selectedClassId]: (prev[selectedClassId] ?? []).filter((r) => r.key !== targetKey),
    }));
    setConfirmRemoveRow(null);
  };

  const handleSaveSections = async () => {
    if (!selectedClassId || savingSections) return;
    for (const row of currentRows) {
      if (!row.name.trim()) {
        onToast('error', 'Every fee section must have a name.');
        return;
      }
      const amt = Number(row.amount);
      if (!Number.isFinite(amt) || amt < 0) {
        onToast('error', 'Section amounts must be 0 or greater.');
        return;
      }
    }

    const payload = currentRows.map((row, idx) => ({
      name: row.name.trim(),
      amount: Math.max(0, Number(row.amount) || 0),
      sort_order: idx,
    }));

    setSavingSections(true);
    setSectionsError(null);
    setSectionsNotDeployed(false);
    const res = await saveHeadFeeSections(session, selectedClassId, payload);
    setSavingSections(false);

    if (res.ok) {
      setAllSections((prev) => [
        ...prev.filter((s) => s.class_id !== selectedClassId),
        ...payload.map((p) => ({ ...p, class_id: selectedClassId })),
      ]);
      onToast('success', `Saved fee sections for ${selectedClassName}.`);
      onSectionsSaved?.();
    } else {
      setSectionsNotDeployed(Boolean(res.notDeployed));
      setSectionsError(res.error || 'Could not save fee sections.');
      onToast(
        'error',
        res.notDeployed
          ? 'Fee sections endpoint is not deployed on server yet.'
          : res.error || 'Could not save fee sections.'
      );
    }
  };

  // Extra fields handlers
  const addExtraField = () => {
    if (design.fee_challan_extra_fields.length >= 10) return;
    setDesign((prev) => ({
      ...prev,
      fee_challan_extra_fields: [...prev.fee_challan_extra_fields, { label: '', value: '' }],
    }));
  };

  const updateExtraField = (index: number, key: keyof FeeChallanExtraField, value: string) => {
    setDesign((prev) => ({
      ...prev,
      fee_challan_extra_fields: prev.fee_challan_extra_fields.map((row, idx) =>
        idx === index ? { ...row, [key]: value } : row
      ),
    }));
  };

  const confirmDeleteExtraField = () => {
    if (!confirmRemoveExtra) return;
    const idx = confirmRemoveExtra.index;
    setDesign((prev) => ({
      ...prev,
      fee_challan_extra_fields: prev.fee_challan_extra_fields.filter((_, i) => i !== idx),
    }));
    setConfirmRemoveExtra(null);
  };

  const handleSaveDesign = async () => {
    if (savingDesign) return;
    if (!design.fee_challan_title.trim()) {
      onToast('error', 'Challan title is required.');
      return;
    }
    const dueDay = Number(design.fee_due_day);
    if (!Number.isFinite(dueDay) || dueDay < 1 || dueDay > 28) {
      onToast('error', 'Due day must be between 1 and 28.');
      return;
    }
    const autoDay = Number(design.fee_auto_send_day);
    if (!Number.isFinite(autoDay) || autoDay < 1 || autoDay > 28) {
      onToast('error', 'Automatic send day must be between 1 and 28.');
      return;
    }

    setSavingDesign(true);
    setDesignError(null);
    setDesignNotDeployed(false);
    const res = await updateHeadChallanDesign(session, {
      ...design,
      fee_due_day: Math.round(dueDay),
      fee_auto_send_day: Math.round(autoDay),
    });
    setSavingDesign(false);

    if (res.ok) {
      setDesign((prev) => ({
        ...prev,
        fee_challan_title: prev.fee_challan_title.trim(),
        fee_due_day: Math.round(dueDay),
        fee_auto_send_day: Math.round(autoDay),
        fee_payment_line: prev.fee_payment_line.trim(),
        fee_challan_note: prev.fee_challan_note.trim(),
        fee_challan_extra_fields: prev.fee_challan_extra_fields
          .map((f) => ({ label: f.label.trim(), value: f.value.trim() }))
          .filter((f) => f.label && f.value)
          .slice(0, 10),
      }));
      onToast('success', 'Challan design saved.');
    } else {
      setDesignNotDeployed(Boolean(res.notDeployed));
      setDesignError(res.error || 'Could not save challan design.');
      onToast(
        'error',
        res.notDeployed
          ? 'Challan design endpoint is not deployed on server yet.'
          : res.error || 'Could not save challan design.'
      );
    }
  };

  // Extra fields currently shown in Live Preview (strictly derived from same state array!)
  const previewExtraFields = design.fee_challan_extra_fields.filter(
    (f) => f.label.trim() || f.value.trim()
  );

  return (
    <div className="space-y-2.5">
      {/* 1. Fee Sections (per class) */}
      <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm overflow-hidden">
        <button
          type="button"
          onClick={() => setSectionsOpen((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#1D0410] dark:bg-[#0A0A0A] text-[#C9A227] flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#1D0410] dark:text-white">
                Fee Sections (Per Class)
              </p>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                Set tuition, lab, transport & custom amounts
              </p>
            </div>
          </div>
          {sectionsOpen ? (
            <ChevronUp className="w-4 h-4 text-neutral-500 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-neutral-500 shrink-0" />
          )}
        </button>

        {sectionsOpen && (
          <div className="px-4 pb-4 pt-1 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
            {sectionsLoading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-neutral-500">
                <Loader2 className="w-4 h-4 animate-spin text-[#C9A227]" />
                <span>Loading fee sections...</span>
              </div>
            ) : (
              <>
                {sectionsError && (
                  <HeadErrorState
                    message={sectionsError}
                    notDeployed={sectionsNotDeployed}
                    onRetry={() => void loadFeeSections()}
                  />
                )}

                {classes.length === 0 ? (
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 py-2">
                    Add a class first to configure fee sections.
                  </p>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <select
                        value={selectedClassId}
                        onChange={(e) => setSelectedClassId(e.target.value)}
                        aria-label="Select class for fee sections"
                        className="flex-1 min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-[#1D0410] dark:text-white"
                      >
                        {classes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} — Rs {formatMoney(classTotalsMap[c.id] ?? 0)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void loadFeeSections()}
                        aria-label="Reload fee sections"
                        className="w-10 h-10 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white flex items-center justify-center shrink-0 border border-neutral-200 dark:border-neutral-700"
                      >
                        <RefreshCw className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="space-y-2">
                      {currentRows.length === 0 ? (
                        <p className="text-[11px] text-neutral-500 dark:text-neutral-400 bg-neutral-50 dark:bg-[#0A0A0A] border border-dashed border-neutral-300 dark:border-neutral-700 rounded-xl p-3 text-center">
                          No fee sections for {selectedClassName} yet. Tap &ldquo;Add row&rdquo; to begin.
                        </p>
                      ) : (
                        currentRows.map((row) => (
                          <div key={row.key} className="flex items-center gap-2">
                            <input
                              type="text"
                              placeholder="Section name (e.g. Tuition)"
                              value={row.name}
                              onChange={(e) => updateSectionRow(row.key, 'name', e.target.value)}
                              className="flex-1 min-w-0 min-h-[40px] px-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
                            />
                            <input
                              type="number"
                              min={0}
                              placeholder="Rs"
                              aria-label="Amount Rs"
                              value={row.amount}
                              onChange={(e) => updateSectionRow(row.key, 'amount', e.target.value)}
                              className="w-24 min-h-[40px] px-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-mono text-[#1D0410] dark:text-white"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmRemoveRow({
                                  key: row.key,
                                  label: row.name.trim() || 'this fee row',
                                })
                              }
                              aria-label="Remove section row"
                              className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 flex items-center justify-center shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={addSectionRow}
                        className="min-h-[38px] px-3 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-[#1D0410] dark:text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add row</span>
                      </button>
                      <div className="text-right">
                        <p className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400">
                          Class Total
                        </p>
                        <p className="text-sm font-bold font-mono tabular-nums text-[#1D0410] dark:text-white">
                          Rs {formatMoney(currentClassTotal)}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={savingSections}
                      onClick={() => void handleSaveSections()}
                      className="w-full min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      {savingSections ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Save className="w-4 h-4" />
                      )}
                      <span>{savingSections ? 'Saving...' : 'Save Sections'}</span>
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* 2. Challan Design & Live Preview */}
      <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm overflow-hidden">
        <button
          type="button"
          onClick={() => setDesignOpen((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
              <Palette className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#1D0410] dark:text-white">
                Challan Design &amp; Preview
              </p>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                Title, due day, extra rows, note &amp; auto-send
              </p>
            </div>
          </div>
          {designOpen ? (
            <ChevronUp className="w-4 h-4 text-neutral-500 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-neutral-500 shrink-0" />
          )}
        </button>

        {designOpen && (
          <div className="px-4 pb-4 pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-4">
            {designLoading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-neutral-500">
                <Loader2 className="w-4 h-4 animate-spin text-[#C9A227]" />
                <span>Loading challan design...</span>
              </div>
            ) : (
              <>
                {designError && (
                  <HeadErrorState
                    message={designError}
                    notDeployed={designNotDeployed}
                    onRetry={() => void loadChallanDesign()}
                  />
                )}

                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2 space-y-1">
                      <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                        Challan Title
                      </label>
                      <input
                        type="text"
                        value={design.fee_challan_title}
                        onChange={(e) =>
                          setDesign((prev) => ({ ...prev, fee_challan_title: e.target.value }))
                        }
                        placeholder="Monthly Fee Challan"
                        className="w-full min-h-[40px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                        Due Day (1–28)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={28}
                        value={design.fee_due_day}
                        onChange={(e) =>
                          setDesign((prev) => ({
                            ...prev,
                            fee_due_day: Number(e.target.value) || 1,
                          }))
                        }
                        className="w-full min-h-[40px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-mono text-[#1D0410] dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                      Payment Line
                    </label>
                    <input
                      type="text"
                      value={design.fee_payment_line}
                      onChange={(e) =>
                        setDesign((prev) => ({ ...prev, fee_payment_line: e.target.value }))
                      }
                      placeholder="e.g. JazzCash 0300-0000000 / Bank Alfalah"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                      Challan Note
                    </label>
                    <textarea
                      rows={2}
                      value={design.fee_challan_note}
                      onChange={(e) =>
                        setDesign((prev) => ({ ...prev, fee_challan_note: e.target.value }))
                      }
                      placeholder="e.g. Please pay before the due date to avoid late fee."
                      className="w-full p-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white resize-none"
                    />
                  </div>

                  {/* Extra challan information */}
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-bold text-[#1D0410] dark:text-white">
                        Extra challan information
                      </label>
                      <span className="text-[11px] font-mono font-semibold text-neutral-500 dark:text-neutral-400">
                        {design.fee_challan_extra_fields.length}/10
                      </span>
                    </div>

                    {design.fee_challan_extra_fields.map((row, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          placeholder="Label (e.g. Campus)"
                          value={row.label}
                          onChange={(e) => updateExtraField(idx, 'label', e.target.value)}
                          className="flex-1 min-w-0 min-h-[38px] px-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
                        />
                        <input
                          type="text"
                          placeholder="Value (e.g. Main)"
                          value={row.value}
                          onChange={(e) => updateExtraField(idx, 'value', e.target.value)}
                          className="flex-1 min-w-0 min-h-[38px] px-2.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-[#1D0410] dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmRemoveExtra({
                              index: idx,
                              label: row.label.trim() || `row ${idx + 1}`,
                            })
                          }
                          aria-label="Remove extra field"
                          className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 flex items-center justify-center shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}

                    <button
                      type="button"
                      disabled={design.fee_challan_extra_fields.length >= 10}
                      onClick={addExtraField}
                      className="min-h-[36px] px-3 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-[#1D0410] dark:text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add field</span>
                    </button>
                  </div>

                  {/* Auto-send */}
                  <div className="p-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 space-y-2.5">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={design.fee_auto_send_enabled}
                        onChange={(e) =>
                          setDesign((prev) => ({
                            ...prev,
                            fee_auto_send_enabled: e.target.checked,
                          }))
                        }
                        className="w-4 h-4 mt-0.5 accent-[#1D0410] dark:accent-[#C9A227] shrink-0"
                      />
                      <span className="text-xs font-semibold text-[#1D0410] dark:text-white leading-snug">
                        Send fee challans to parents automatically on day {design.fee_auto_send_day}{' '}
                        of every month
                      </span>
                    </label>
                    <div className="flex items-center justify-between gap-3 pl-6">
                      <label className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                        Automatic send day (1–28)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={28}
                        value={design.fee_auto_send_day}
                        onChange={(e) =>
                          setDesign((prev) => ({
                            ...prev,
                            fee_auto_send_day: Math.min(28, Math.max(1, Number(e.target.value) || 1)),
                          }))
                        }
                        className="w-20 min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs font-mono text-[#1D0410] dark:text-white text-center"
                      />
                    </div>
                  </div>
                </div>

                {/* Live Preview Card — driven directly from the SAME `design` state */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#1D0410] dark:text-[#C9A227]">
                    <Eye className="w-3.5 h-3.5" />
                    <span>Live Challan Preview</span>
                  </div>
                  <div className="rounded-2xl border border-[#C9A227]/60 bg-white dark:bg-[#0A0A0A] p-4 shadow-sm space-y-2.5 text-xs">
                    <div className="text-center border-b border-neutral-200 dark:border-neutral-800 pb-2">
                      <p className="text-[10px] uppercase tracking-wider font-semibold text-neutral-500 dark:text-neutral-400">
                        {session.schoolName || 'School Name'}
                      </p>
                      <p className="text-sm font-bold text-[#1D0410] dark:text-white mt-0.5">
                        {design.fee_challan_title.trim() || 'Monthly Fee Challan'}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between gap-2">
                        <span className="text-neutral-500 dark:text-neutral-400">Student</span>
                        <span className="font-semibold text-[#1D0410] dark:text-white">
                          Student Name (Preview)
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-neutral-500 dark:text-neutral-400">Class</span>
                        <span className="font-semibold text-[#1D0410] dark:text-white">
                          {selectedClassName}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-neutral-500 dark:text-neutral-400">Month</span>
                        <span className="font-semibold text-[#1D0410] dark:text-white font-mono">
                          {previewMonth}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-neutral-500 dark:text-neutral-400">Due Date</span>
                        <span className="font-semibold text-[#1D0410] dark:text-white">
                          Day {design.fee_due_day || 10} of month
                        </span>
                      </div>
                      {previewExtraFields.map((f, idx) => (
                        <div key={idx} className="flex justify-between gap-2">
                          <span className="text-neutral-500 dark:text-neutral-400">
                            {f.label.trim() || 'Label'}
                          </span>
                          <span className="font-semibold text-[#1D0410] dark:text-white text-right">
                            {f.value.trim() || '—'}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-1">
                      {currentRows.length > 0 ? (
                        currentRows.map((row) => (
                          <div key={row.key} className="flex justify-between gap-2">
                            <span className="text-neutral-600 dark:text-neutral-300">
                              {row.name.trim() || 'Section'}
                            </span>
                            <span className="font-mono text-[#1D0410] dark:text-white">
                              Rs {formatMoney(Number(row.amount) || 0)}
                            </span>
                          </div>
                        ))
                      ) : (
                        <div className="flex justify-between gap-2 text-neutral-500 dark:text-neutral-400 italic">
                          <span>Class Fee Sections</span>
                          <span className="font-mono">Rs 0</span>
                        </div>
                      )}
                      <div className="flex justify-between gap-2 pt-1.5 border-t border-neutral-200 dark:border-neutral-800 font-bold text-[#1D0410] dark:text-white">
                        <span>Total</span>
                        <span className="font-mono">Rs {formatMoney(currentClassTotal)}</span>
                      </div>
                    </div>

                    {design.fee_payment_line.trim() && (
                      <div className="p-2 rounded-lg bg-neutral-50 dark:bg-[#1A1A1A] text-[11px] text-[#1D0410] dark:text-neutral-200">
                        <span className="font-semibold">Payment: </span>
                        {design.fee_payment_line.trim()}
                      </div>
                    )}

                    {design.fee_challan_note.trim() && (
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                        {design.fee_challan_note.trim()}
                      </p>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={savingDesign}
                  onClick={() => void handleSaveDesign()}
                  className="w-full min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {savingDesign ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>{savingDesign ? 'Saving...' : 'Save Challan Design'}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <HeadConfirmDialog
        open={Boolean(confirmRemoveRow)}
        title="Remove fee section?"
        description={`Remove "${confirmRemoveRow?.label || 'this row'}" from ${selectedClassName}? Changes apply once you tap Save Sections.`}
        confirmLabel="Remove"
        danger
        onConfirm={confirmDeleteSectionRow}
        onCancel={() => setConfirmRemoveRow(null)}
      />

      <HeadConfirmDialog
        open={Boolean(confirmRemoveExtra)}
        title="Remove extra field?"
        description={`Remove "${confirmRemoveExtra?.label || 'this field'}" from the challan design?`}
        confirmLabel="Remove"
        danger
        onConfirm={confirmDeleteExtraField}
        onCancel={() => setConfirmRemoveExtra(null)}
      />
    </div>
  );
};
