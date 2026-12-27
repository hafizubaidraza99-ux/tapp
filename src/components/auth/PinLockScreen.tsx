import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Lock,
  Delete,
  Loader2,
  AlertCircle,
  Users,
  X,
  ShieldCheck,
  Building2,
  GraduationCap,
  UserRound,
  Plus,
} from 'lucide-react';
import { ParentSession, SavedAccount, TeacherSession } from '../../types';
import { getAccountKey } from '../../services/accountService';
import { loginWithPinById } from '../../services/authService';
import { loginParentWithPinById } from '../../services/parentService';
import {
  clearRateLimit,
  getRateLimitStatus,
  hasExplicitAppPin,
  hasLocalAppPin,
  recordFailedPinAttempt,
  setLocalAppPin,
  verifyLocalAppPin,
} from '../../services/appLockService';
import {
  getSavedSchoolName,
  getSchoolDetails,
  isGenericSchoolName,
} from '../../services/schoolService';
import { CONNECTION_ERROR_MESSAGE } from '../../lib/supabase';
import { AmelinaLogo } from '../common/AmelinaLogo';
import { ThemeToggleButton } from '../common/ThemeToggleButton';

interface PinLockScreenProps {
  account: SavedAccount;
  accounts: SavedAccount[];
  onUnlocked: (
    account: SavedAccount,
    refreshed?: { teacherSession?: TeacherSession; parentSession?: ParentSession }
  ) => void;
  onSwitchAccount: (account: SavedAccount) => void;
  onAddAccount?: () => void;
  onForgotPin: (account: SavedAccount) => void;
  onSchoolNameResolved?: (account: SavedAccount, schoolName: string) => void;
}

type LockMode = 'verify' | 'create' | 'confirm';

function roleLabel(role: SavedAccount['role']): string {
  if (role === 'head') return 'Principal / Head';
  if (role === 'teacher') return 'Teacher';
  return 'Parent';
}

function RoleIcon({ role, className }: { role: SavedAccount['role']; className?: string }) {
  if (role === 'head') return <Building2 className={className} />;
  if (role === 'teacher') return <GraduationCap className={className} />;
  return <UserRound className={className} />;
}

function formatCountdown(totalSeconds: number): string {
  if (totalSeconds >= 60) {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }
  return `${totalSeconds}s`;
}

export const PinLockScreen: React.FC<PinLockScreenProps> = ({
  account,
  accounts,
  onUnlocked,
  onSwitchAccount,
  onAddAccount,
  onForgotPin,
  onSchoolNameResolved,
}) => {
  const accountKey = getAccountKey(account.role, account.id);
  const [resolvedSchoolNames, setResolvedSchoolNames] = useState<Record<string, string>>({});
  const onSchoolNameResolvedRef = useRef(onSchoolNameResolved);
  useEffect(() => {
    onSchoolNameResolvedRef.current = onSchoolNameResolved;
  }, [onSchoolNameResolved]);

  const attemptedSchoolIdsRef = useRef<Set<string>>(new Set());
  const notifiedSchoolNamesRef = useRef<Map<string, string>>(new Map());
  const accountTargetsRef = useRef<SavedAccount[]>([]);
  accountTargetsRef.current = [account, ...accounts];

  const getAccountSchoolId = useCallback((acc: SavedAccount): string => {
    return (
      acc.parentSession?.school_id ||
      acc.teacherSession?.schoolId ||
      acc.headSession?.schoolId ||
      ''
    );
  }, []);

  const needsSchoolNameResolution = useCallback((acc: SavedAccount): boolean => {
    if (isGenericSchoolName(acc.schoolName)) return true;
    if (acc.role === 'parent' && acc.parentSession && isGenericSchoolName(acc.parentSession.school_name)) {
      return true;
    }
    return false;
  }, []);

  const getDisplaySchoolName = useCallback(
    (acc: SavedAccount): string => {
      const key = getAccountKey(acc.role, acc.id);
      if (resolvedSchoolNames[key]) return resolvedSchoolNames[key];
      const schoolId = getAccountSchoolId(acc);
      if (schoolId && resolvedSchoolNames[schoolId]) return resolvedSchoolNames[schoolId];
      if (!isGenericSchoolName(acc.schoolName)) return acc.schoolName.trim();
      const sessionName =
        acc.parentSession?.school_name ||
        acc.teacherSession?.schoolName ||
        acc.headSession?.schoolName ||
        '';
      if (!isGenericSchoolName(sessionName)) return sessionName.trim();
      const cachedName = getSavedSchoolName(schoolId);
      if (cachedName) return cachedName;
      return acc.schoolName || 'School';
    },
    [resolvedSchoolNames, getAccountSchoolId]
  );

  // Build a stable primitive signature of accounts that genuinely need school name resolution
  const pendingResolutionSignature = [account, ...accounts]
    .map((acc) => {
      const schoolId = getAccountSchoolId(acc);
      if (!schoolId || !needsSchoolNameResolution(acc)) return '';
      const key = getAccountKey(acc.role, acc.id);
      return `${key}@${schoolId}`;
    })
    .filter(Boolean)
    .sort()
    .join('|');

  // Resolve real school name for lock screen chip & switcher without looping
  useEffect(() => {
    if (!pendingResolutionSignature) return;

    let cancelled = false;
    const targets = accountTargetsRef.current;
    const uniqueTargets = new Map<string, { acc: SavedAccount; schoolId: string }>();

    targets.forEach((acc) => {
      const schoolId = getAccountSchoolId(acc);
      if (!schoolId || !needsSchoolNameResolution(acc)) return;
      const key = getAccountKey(acc.role, acc.id);
      uniqueTargets.set(key, { acc, schoolId });
    });

    if (uniqueTargets.size === 0) return;

    const cachedUpdates: Record<string, string> = {};
    const schoolIdsToFetch: string[] = [];
    const seenFetchIds = new Set<string>();

    uniqueTargets.forEach(({ acc, schoolId }, key) => {
      const cached = getSavedSchoolName(schoolId);
      if (cached && !isGenericSchoolName(cached)) {
        cachedUpdates[schoolId] = cached;
        cachedUpdates[key] = cached;
        if (notifiedSchoolNamesRef.current.get(key) !== cached) {
          notifiedSchoolNamesRef.current.set(key, cached);
          onSchoolNameResolvedRef.current?.(acc, cached);
        }
        return;
      }
      if (!attemptedSchoolIdsRef.current.has(schoolId) && !seenFetchIds.has(schoolId)) {
        seenFetchIds.add(schoolId);
        attemptedSchoolIdsRef.current.add(schoolId);
        schoolIdsToFetch.push(schoolId);
      }
    });

    if (Object.keys(cachedUpdates).length > 0) {
      setResolvedSchoolNames((prev) => {
        let changed = false;
        for (const [k, v] of Object.entries(cachedUpdates)) {
          if (prev[k] !== v) {
            changed = true;
            break;
          }
        }
        return changed ? { ...prev, ...cachedUpdates } : prev;
      });
    }

    if (schoolIdsToFetch.length === 0) return;

    void Promise.allSettled(
      schoolIdsToFetch.map(async (schoolId) => {
        const res = await getSchoolDetails(schoolId);
        return { schoolId, name: res?.school?.name || '' };
      })
    ).then((results) => {
      if (cancelled) return;
      const updates: Record<string, string> = {};
      results.forEach((r) => {
        if (r.status === 'fulfilled' && r.value.name && !isGenericSchoolName(r.value.name)) {
          const clean = r.value.name.trim();
          updates[r.value.schoolId] = clean;
          accountTargetsRef.current.forEach((acc) => {
            const schoolId = getAccountSchoolId(acc);
            const key = getAccountKey(acc.role, acc.id);
            if (schoolId === r.value.schoolId && needsSchoolNameResolution(acc)) {
              updates[key] = clean;
              if (notifiedSchoolNamesRef.current.get(key) !== clean) {
                notifiedSchoolNamesRef.current.set(key, clean);
                onSchoolNameResolvedRef.current?.(acc, clean);
              }
            }
          });
        }
      });
      if (Object.keys(updates).length > 0) {
        setResolvedSchoolNames((prev) => {
          let changed = false;
          for (const [k, v] of Object.entries(updates)) {
            if (prev[k] !== v) {
              changed = true;
              break;
            }
          }
          return changed ? { ...prev, ...updates } : prev;
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [pendingResolutionSignature, getAccountSchoolId, needsSchoolNameResolution]);
  const needsHeadCreate = account.role === 'head' && !hasLocalAppPin(accountKey);

  const [mode, setMode] = useState<LockMode>(needsHeadCreate ? 'create' : 'verify');
  const [digits, setDigits] = useState<string>('');
  const [firstPin, setFirstPin] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState<boolean>(false);
  const [countdown, setCountdown] = useState<number>(() =>
    getRateLimitStatus(accountKey).remainingSeconds
  );
  const [showForgotConfirm, setShowForgotConfirm] = useState<boolean>(false);
  const [showSwitchSheet, setShowSwitchSheet] = useState<boolean>(false);

  const submittingRef = useRef<boolean>(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset state whenever the locked account changes
  useEffect(() => {
    const createNeeded = account.role === 'head' && !hasLocalAppPin(accountKey);
    setMode(createNeeded ? 'create' : 'verify');
    setDigits('');
    setFirstPin('');
    setError(null);
    setBusy(false);
    setShowForgotConfirm(false);
    setShowSwitchSheet(false);
    submittingRef.current = false;
    setCountdown(getRateLimitStatus(accountKey).remainingSeconds);
  }, [accountKey, account.role]);

  // Live countdown ticker when rate-limited
  useEffect(() => {
    if (countdown <= 0) return;
    const interval = setInterval(() => {
      const status = getRateLimitStatus(accountKey);
      setCountdown(status.remainingSeconds);
      if (status.remainingSeconds <= 0) {
        setError(null);
      }
    }, 500);
    return () => clearInterval(interval);
  }, [countdown, accountKey]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const triggerShake = useCallback(() => {
    setShake(true);
    setTimeout(() => setShake(false), 380);
  }, []);

  const submitPin = useCallback(
    async (enteredPin: string) => {
      if (submittingRef.current) return;
      if (enteredPin.length !== 4) return;

      if (mode === 'create') {
        setFirstPin(enteredPin);
        setDigits('');
        setError(null);
        setMode('confirm');
        return;
      }

      if (mode === 'confirm') {
        if (enteredPin !== firstPin) {
          setDigits('');
          setFirstPin('');
          setMode('create');
          setError('PINs did not match. Please enter a new 4-digit PIN.');
          triggerShake();
          return;
        }
        submittingRef.current = true;
        setBusy(true);
        setError(null);
        try {
          await setLocalAppPin(accountKey, enteredPin);
          clearRateLimit(accountKey);
          onUnlocked(account);
        } catch {
          setError('Could not save your PIN. Please try again.');
          setDigits('');
          setFirstPin('');
          setMode('create');
        } finally {
          setBusy(false);
          submittingRef.current = false;
        }
        return;
      }

      // VERIFY mode
      const currentLimit = getRateLimitStatus(accountKey);
      if (currentLimit.remainingSeconds > 0) {
        setCountdown(currentLimit.remainingSeconds);
        setDigits('');
        setError(`Too many attempts. Try again in ${formatCountdown(currentLimit.remainingSeconds)}.`);
        return;
      }

      submittingRef.current = true;
      setBusy(true);
      setError(null);

      try {
        if (account.role === 'head') {
          const ok = await verifyLocalAppPin(accountKey, enteredPin);
          if (ok) {
            clearRateLimit(accountKey);
            onUnlocked(account);
            return;
          }
          const rl = recordFailedPinAttempt(accountKey);
          setDigits('');
          triggerShake();
          if (rl.remainingSeconds > 0) {
            setCountdown(rl.remainingSeconds);
            setError(`Too many wrong attempts. Try again in ${formatCountdown(rl.remainingSeconds)}.`);
          } else {
            setError(
              `Wrong PIN. ${rl.attemptsLeftBeforeDelay} ${
                rl.attemptsLeftBeforeDelay === 1 ? 'try' : 'tries'
              } left before cooldown.`
            );
          }
          return;
        }

        if (account.role === 'teacher' && hasExplicitAppPin(accountKey)) {
          const ok = await verifyLocalAppPin(accountKey, enteredPin);
          if (ok) {
            clearRateLimit(accountKey);
            onUnlocked(account);
            return;
          }
          const rl = recordFailedPinAttempt(accountKey);
          setDigits('');
          triggerShake();
          if (rl.remainingSeconds > 0) {
            setCountdown(rl.remainingSeconds);
            setError(`Too many wrong attempts. Try again in ${formatCountdown(rl.remainingSeconds)}.`);
          } else {
            setError(
              `Wrong PIN. ${rl.attemptsLeftBeforeDelay} ${
                rl.attemptsLeftBeforeDelay === 1 ? 'try' : 'tries'
              } left before cooldown.`
            );
          }
          return;
        }

        if (account.role === 'teacher') {
          const res = await loginWithPinById(account.id, enteredPin);
          if (res.success && res.session) {
            clearRateLimit(accountKey);
            await setLocalAppPin(accountKey, enteredPin, 'login_fallback').catch(() => {});
            onUnlocked(account, { teacherSession: res.session });
            return;
          }
          // Offline fallback ONLY on connection error if a local salted hash exists
          if (res.error === CONNECTION_ERROR_MESSAGE && hasLocalAppPin(accountKey)) {
            const localOk = await verifyLocalAppPin(accountKey, enteredPin);
            if (localOk) {
              clearRateLimit(accountKey);
              onUnlocked(account);
              return;
            }
          }
          const rl = recordFailedPinAttempt(accountKey, res.lockedUntil);
          setDigits('');
          triggerShake();
          if (rl.remainingSeconds > 0) {
            setCountdown(rl.remainingSeconds);
            setError(
              res.reason === 'locked' && res.error
                ? res.error
                : `Too many wrong attempts. Try again in ${formatCountdown(rl.remainingSeconds)}.`
            );
          } else {
            setError(
              res.error && res.error !== CONNECTION_ERROR_MESSAGE
                ? res.error
                : `Wrong PIN. ${rl.attemptsLeftBeforeDelay} ${
                    rl.attemptsLeftBeforeDelay === 1 ? 'try' : 'tries'
                  } left before cooldown.`
            );
          }
          return;
        }

        // Parent role — custom local App PIN takes precedence if explicitly set
        if (hasExplicitAppPin(accountKey)) {
          const ok = await verifyLocalAppPin(accountKey, enteredPin);
          if (ok) {
            clearRateLimit(accountKey);
            onUnlocked(account);
            return;
          }
          const rl = recordFailedPinAttempt(accountKey);
          setDigits('');
          triggerShake();
          if (rl.remainingSeconds > 0) {
            setCountdown(rl.remainingSeconds);
            setError(`Too many wrong attempts. Try again in ${formatCountdown(rl.remainingSeconds)}.`);
          } else {
            setError(
              `Wrong PIN. ${rl.attemptsLeftBeforeDelay} ${
                rl.attemptsLeftBeforeDelay === 1 ? 'try' : 'tries'
              } left before cooldown.`
            );
          }
          return;
        }

        const res = await loginParentWithPinById(account.id, enteredPin);
        if (res.success && res.session) {
          clearRateLimit(accountKey);
          await setLocalAppPin(accountKey, enteredPin, 'login_fallback').catch(() => {});
          onUnlocked(account, { parentSession: res.session });
          return;
        }
        if (res.error === CONNECTION_ERROR_MESSAGE && hasLocalAppPin(accountKey)) {
          const localOk = await verifyLocalAppPin(accountKey, enteredPin);
          if (localOk) {
            clearRateLimit(accountKey);
            onUnlocked(account);
            return;
          }
        }
        const rl = recordFailedPinAttempt(accountKey, res.lockedUntil);
        setDigits('');
        triggerShake();
        if (rl.remainingSeconds > 0) {
          setCountdown(rl.remainingSeconds);
          setError(
            res.reason === 'locked' && res.error
              ? res.error
              : `Too many wrong attempts. Try again in ${formatCountdown(rl.remainingSeconds)}.`
          );
        } else {
          setError(
            res.error && res.error !== CONNECTION_ERROR_MESSAGE
              ? res.error
              : `Wrong PIN. ${rl.attemptsLeftBeforeDelay} ${
                  rl.attemptsLeftBeforeDelay === 1 ? 'try' : 'tries'
                } left before cooldown.`
          );
        }
      } catch {
        setDigits('');
        setError('Could not verify PIN. Please try again.');
      } finally {
        setBusy(false);
        submittingRef.current = false;
      }
    },
    [account, accountKey, firstPin, mode, onUnlocked, triggerShake]
  );

  const handleDigit = useCallback(
    (d: string) => {
      if (busy || countdown > 0 || showForgotConfirm || showSwitchSheet) return;
      setError(null);
      setDigits((prev) => {
        if (prev.length >= 4) return prev;
        const next = `${prev}${d}`;
        if (next.length === 4) {
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(() => {
            void submitPin(next);
          }, 90);
        }
        return next;
      });
    },
    [busy, countdown, showForgotConfirm, showSwitchSheet, submitPin]
  );

  const handleBackspace = useCallback(() => {
    if (busy || countdown > 0) return;
    setError(null);
    setDigits((prev) => prev.slice(0, -1));
  }, [busy, countdown]);

  const handleClear = useCallback(() => {
    if (busy || countdown > 0) return;
    setError(null);
    setDigits('');
  }, [busy, countdown]);

  // Physical keyboard support for convenience
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showForgotConfirm || showSwitchSheet) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleClear();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDigit, handleBackspace, handleClear, showForgotConfirm, showSwitchSheet]);

  const isLockedOut = countdown > 0;
  const titleText =
    mode === 'create'
      ? 'Create App PIN'
      : mode === 'confirm'
        ? 'Confirm App PIN'
        : 'Enter PIN to Unlock';
  const subtitleText =
    mode === 'create'
      ? 'Set a 4-digit PIN to protect your Principal account on this device.'
      : mode === 'confirm'
        ? 'Re-enter your 4-digit PIN to confirm.'
        : 'Enter your 4-digit PIN to continue.';

  return (
    <div className="relative flex-1 flex flex-col bg-white dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white overflow-y-auto">
      <div className="absolute top-4 right-4 z-10">
        <ThemeToggleButton variant="icon" />
      </div>
      <div className="flex-1 flex flex-col items-center justify-between px-6 py-8 max-w-sm w-full mx-auto">
        {/* Top brand & account identity */}
        <div className="w-full flex flex-col items-center text-center space-y-3">
          <div className="relative">
            <AmelinaLogo size="lg" />
            <div className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#1D0410] dark:bg-[#C9A227] text-[#C9A227] dark:text-[#0A0A0A] flex items-center justify-center ring-2 ring-white dark:ring-[#0A0A0A]">
              {mode === 'verify' ? (
                <Lock className="w-3 h-3" />
              ) : (
                <ShieldCheck className="w-3 h-3" />
              )}
            </div>
          </div>

          <div className="px-3.5 py-2 rounded-2xl bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 flex items-center gap-2.5 max-w-full">
            <div className="w-8 h-8 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
              <RoleIcon role={account.role} className="w-4 h-4" />
            </div>
            <div className="text-left min-w-0">
              <p className="text-xs font-bold truncate leading-tight">
                {account.name || roleLabel(account.role)}
              </p>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                {roleLabel(account.role)} · {getDisplaySchoolName(account)}
              </p>
            </div>
          </div>

          <div className="pt-1 space-y-1">
            <h1 className="text-lg font-bold tracking-tight">{titleText}</h1>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed max-w-[260px]">
              {subtitleText}
            </p>
          </div>
        </div>

        {/* Masked PIN dots + status/error */}
        <div className="w-full flex flex-col items-center my-6 space-y-4">
          <div
            className={`flex items-center justify-center gap-4 ${
              shake ? 'animate-pulse' : ''
            }`}
            aria-label={`${digits.length} of 4 digits entered`}
          >
            {[0, 1, 2, 3].map((idx) => {
              const filled = idx < digits.length;
              return (
                <div
                  key={idx}
                  className={`w-4 h-4 rounded-full transition-all duration-150 ${
                    error && !busy && !filled
                      ? 'border-2 border-rose-500 bg-transparent'
                      : filled
                        ? 'bg-[#1D0410] dark:bg-[#C9A227] scale-110'
                        : 'border-2 border-neutral-300 dark:border-neutral-600 bg-transparent'
                  }`}
                />
              );
            })}
          </div>

          <div className="min-h-[36px] flex items-center justify-center text-center px-2">
            {busy ? (
              <div className="flex items-center gap-2 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                <Loader2 className="w-4 h-4 animate-spin text-[#1D0410] dark:text-[#C9A227]" />
                <span>{mode === 'confirm' ? 'Saving PIN...' : 'Verifying...'}</span>
              </div>
            ) : isLockedOut ? (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Try again in {formatCountdown(countdown)}</span>
              </div>
            ) : error ? (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : null}
          </div>
        </div>

        {/* Numeric Keypad */}
        <div className="w-full max-w-[280px] grid grid-cols-3 gap-3">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              disabled={busy || isLockedOut}
              onClick={() => handleDigit(d)}
              className="h-14 rounded-2xl bg-neutral-100 dark:bg-[#1A1A1A] hover:bg-neutral-200 dark:hover:bg-[#262626] active:scale-95 border border-neutral-200/80 dark:border-neutral-800 text-xl font-bold tabular-nums transition-all disabled:opacity-40 disabled:active:scale-100"
            >
              {d}
            </button>
          ))}
          <button
            type="button"
            disabled={busy || isLockedOut || digits.length === 0}
            onClick={handleClear}
            className="h-14 rounded-2xl text-xs font-semibold text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#262626] active:scale-95 transition-all disabled:opacity-30"
          >
            Clear
          </button>
          <button
            type="button"
            disabled={busy || isLockedOut}
            onClick={() => handleDigit('0')}
            className="h-14 rounded-2xl bg-neutral-100 dark:bg-[#1A1A1A] hover:bg-neutral-200 dark:hover:bg-[#262626] active:scale-95 border border-neutral-200/80 dark:border-neutral-800 text-xl font-bold tabular-nums transition-all disabled:opacity-40 disabled:active:scale-100"
          >
            0
          </button>
          <button
            type="button"
            disabled={busy || isLockedOut || digits.length === 0}
            onClick={handleBackspace}
            aria-label="Delete digit"
            className="h-14 rounded-2xl flex items-center justify-center text-[#1D0410] dark:text-white hover:bg-neutral-100 dark:hover:bg-[#262626] active:scale-95 transition-all disabled:opacity-30"
          >
            <Delete className="w-5 h-5" />
          </button>
        </div>

        {/* Footer actions */}
        <div className="w-full pt-6 flex items-center justify-center gap-4">
          {(accounts.length > 1 || Boolean(onAddAccount)) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setShowSwitchSheet(true)}
              className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-[#1D0410] dark:text-[#C9A227] hover:bg-neutral-100 dark:hover:bg-[#262626] flex items-center gap-1.5 transition-colors"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Switch account</span>
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => setShowForgotConfirm(true)}
            className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-neutral-500 dark:text-neutral-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-neutral-100 dark:hover:bg-[#262626] transition-colors"
          >
            Forgot PIN?
          </button>
        </div>
      </div>

      {/* Forgot PIN confirm dialog */}
      {showForgotConfirm && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-700 p-5 space-y-4 shadow-xl">
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-[#1D0410] dark:text-white">
                Remove this account?
              </h2>
              <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                This will sign out and remove{' '}
                <span className="font-semibold">
                  {account.name || roleLabel(account.role)}
                </span>{' '}
                from this device so you can log in again. Any other saved accounts will stay untouched.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowForgotConfirm(false)}
                className="flex-1 min-h-[44px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-xs font-semibold text-[#1D0410] dark:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowForgotConfirm(false);
                  onForgotPin(account);
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-rose-600 text-white text-xs font-bold"
              >
                Remove & Sign in
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Switch saved account sheet */}
      {showSwitchSheet && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-end justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-700 overflow-hidden shadow-xl">
            <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
              <h2 className="text-sm font-bold">Choose saved account</h2>
              <button
                type="button"
                onClick={() => setShowSwitchSheet(false)}
                aria-label="Close"
                className="w-9 h-9 rounded-xl hover:bg-neutral-100 dark:hover:bg-[#262626] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto p-2 space-y-1">
              {accounts.map((item) => {
                const key = getAccountKey(item.role, item.id);
                const isCurrent = key === accountKey;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setShowSwitchSheet(false);
                      if (!isCurrent) onSwitchAccount(item);
                    }}
                    className={`w-full p-3 rounded-xl flex items-center gap-3 text-left transition-colors ${
                      isCurrent
                        ? 'bg-[#1D0410]/10 dark:bg-[#C9A227]/15 border border-[#C9A227]/40'
                        : 'hover:bg-neutral-100 dark:hover:bg-[#262626]'
                    }`}
                  >
                    <div className="w-9 h-9 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
                      <RoleIcon role={item.role} className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold truncate">
                        {item.name || roleLabel(item.role)}
                      </p>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                        {roleLabel(item.role)} · {getDisplaySchoolName(item)}
                      </p>
                    </div>
                    {isCurrent && (
                      <span className="text-[10px] font-bold text-[#C9A227]">Selected</span>
                    )}
                  </button>
                );
              })}
            </div>
            {onAddAccount && (
              <div className="p-3 border-t border-neutral-200 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => {
                    setShowSwitchSheet(false);
                    onAddAccount();
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-semibold text-xs flex items-center justify-center gap-2 transition-all active:scale-[0.98]"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>Add account</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
