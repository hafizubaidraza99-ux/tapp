import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Plus,
  LogOut,
  Users,
  GraduationCap,
  Building2,
} from 'lucide-react';
import { SavedAccount } from '../../types';
import { getAccountKey, upsertAccount } from '../../services/accountService';
import {
  getSavedSchoolName,
  getSchoolDetails,
  isGenericSchoolName,
  saveSchoolName,
} from '../../services/schoolService';

interface AccountsModalProps {
  accounts: SavedAccount[];
  activeKey: string | null;
  onSwitchAccount: (account: SavedAccount) => void;
  onAddAccount: () => void;
  onRemoveAccount: (account: SavedAccount) => void | Promise<void>;
  onClose: () => void;
}

export const AccountsModal: React.FC<AccountsModalProps> = ({
  accounts,
  activeKey,
  onSwitchAccount,
  onAddAccount,
  onRemoveAccount,
  onClose,
}) => {
  const [confirmRemove, setConfirmRemove] = useState<SavedAccount | null>(null);
  const [removing, setRemoving] = useState<boolean>(false);
  const [resolvedNames, setResolvedNames] = useState<Record<string, string>>({});

  const getAccountSchoolId = (account: SavedAccount): string => {
    if (account.role === 'teacher') return account.teacherSession?.schoolId || '';
    if (account.role === 'head') return account.headSession?.schoolId || '';
    return account.parentSession?.school_id || '';
  };

  const getDisplaySchoolName = (account: SavedAccount): string => {
    if (!isGenericSchoolName(account.schoolName)) return account.schoolName.trim();
    const schoolId = getAccountSchoolId(account);
    if (schoolId) {
      if (resolvedNames[schoolId] && !isGenericSchoolName(resolvedNames[schoolId])) {
        return resolvedNames[schoolId];
      }
      const cached = getSavedSchoolName(schoolId);
      if (cached && !isGenericSchoolName(cached)) return cached;
    }
    return account.schoolName || 'School';
  };

  const attemptedSchoolIdsRef = React.useRef<Set<string>>(new Set());
  const accountsRef = React.useRef<SavedAccount[]>(accounts);
  accountsRef.current = accounts;

  const missingSignature = accounts
    .map((acc) => {
      if (!isGenericSchoolName(acc.schoolName)) return '';
      const sid = getAccountSchoolId(acc);
      return sid ? `${getAccountKey(acc.role, acc.id)}@${sid}` : '';
    })
    .filter(Boolean)
    .sort()
    .join('|');

  useEffect(() => {
    if (!missingSignature) return;
    const currentAccounts = accountsRef.current;
    const missingSchoolIds = new Set<string>();

    for (const acc of currentAccounts) {
      if (!isGenericSchoolName(acc.schoolName)) continue;
      const sid = getAccountSchoolId(acc);
      if (!sid) continue;
      const cached = getSavedSchoolName(sid);
      if (cached && !isGenericSchoolName(cached)) {
        setResolvedNames((prev) => (prev[sid] === cached ? prev : { ...prev, [sid]: cached }));
        upsertAccount({ ...acc, schoolName: cached }, false);
      } else if (!attemptedSchoolIdsRef.current.has(sid)) {
        attemptedSchoolIdsRef.current.add(sid);
        missingSchoolIds.add(sid);
      }
    }
    if (missingSchoolIds.size === 0) return;

    let cancelled = false;
    missingSchoolIds.forEach((sid) => {
      void getSchoolDetails(sid, { force: true })
        .then((details) => {
          if (cancelled) return;
          const serverName = String(details?.school?.name ?? '').trim();
          if (serverName && !isGenericSchoolName(serverName)) {
            saveSchoolName(sid, serverName);
            setResolvedNames((prev) =>
              prev[sid] === serverName ? prev : { ...prev, [sid]: serverName }
            );
            accountsRef.current.forEach((acc) => {
              if (getAccountSchoolId(acc) === sid && isGenericSchoolName(acc.schoolName)) {
                upsertAccount({ ...acc, schoolName: serverName }, false);
              }
            });
          }
        })
        .catch(() => null);
    });
    return () => {
      cancelled = true;
    };
  }, [missingSignature]);

  const handleConfirmRemove = async () => {
    if (!confirmRemove || removing) return;
    setRemoving(true);
    try {
      await onRemoveAccount(confirmRemove);
      setConfirmRemove(null);
    } finally {
      setRemoving(false);
    }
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
              Accounts
            </h2>
          </div>
          <Users className="w-5 h-5 text-[#C9A227] shrink-0" />
        </div>

        {/* Saved Accounts List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-white dark:bg-[#0A0A0A]">
          {accounts.map((account) => {
            const key = getAccountKey(account.role, account.id);
            const isActive = key === activeKey;
            const initial = (account.name || '').trim().charAt(0).toUpperCase() ||
              (account.role === 'teacher' ? 'T' : 'P');
            const roleLabel =
              account.role === 'teacher'
                ? 'Teacher'
                : account.role === 'head'
                  ? 'Principal'
                  : 'Parent';

            return (
              <div
                key={key}
                className={`rounded-2xl border shadow-sm transition-colors flex items-center gap-2 p-2 ${
                  isActive
                    ? 'bg-white dark:bg-[#1A1A1A] border-[#FFFFFF]'
                    : 'bg-neutral-50 dark:bg-[#1A1A1A]/70 border-neutral-200 dark:border-neutral-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSwitchAccount(account)}
                  className="flex-1 min-w-0 flex items-center gap-3 p-2 text-left rounded-xl hover:bg-neutral-100/70 dark:hover:bg-[#262626] transition-colors min-h-[56px]"
                >
                  <div
                    className={`w-11 h-11 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 ${
                      isActive
                        ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A]'
                        : 'bg-neutral-200 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white'
                    }`}
                  >
                    {initial}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                        {account.name}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 shrink-0">
                        {account.role === 'teacher' ? (
                          <GraduationCap className="w-3.5 h-3.5 text-[#C9A227]" />
                        ) : account.role === 'head' ? (
                          <Building2 className="w-3.5 h-3.5 text-[#C9A227]" />
                        ) : (
                          <Users className="w-3.5 h-3.5 text-[#C9A227]" />
                        )}
                        {roleLabel}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                      {getDisplaySchoolName(account)}
                    </p>
                  </div>

                  {isActive && (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setConfirmRemove(account)}
                  aria-label={`Remove ${account.name}`}
                  className="w-11 h-11 rounded-xl bg-white dark:bg-[#0A0A0A] hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-neutral-200 dark:border-neutral-700 text-rose-600 flex items-center justify-center shrink-0 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>

        {/* Bottom Add Account Action */}
        <div className="shrink-0 p-4 border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A]">
          <button
            type="button"
            onClick={onAddAccount}
            className="w-full min-h-[48px] px-4 rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98] ios-active"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Add account</span>
          </button>
        </div>
      </div>

      {/* In-App Remove Account Confirmation Modal */}
      {confirmRemove && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl border border-[#FFFFFF] space-y-4">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto sm:hidden" />

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                Remove account?
              </h3>
              <p className="text-sm text-neutral-700 dark:text-neutral-200 leading-relaxed">
                Sign out <strong>{confirmRemove.name}</strong> ({getDisplaySchoolName(confirmRemove)}) from this device?
              </p>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={removing}
                onClick={() => {
                  if (removing) return;
                  setConfirmRemove(null);
                }}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={removing}
                onClick={handleConfirmRemove}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {removing ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
