import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Delete,
  KeyRound,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';

export interface PinActionResult {
  ok: boolean;
  error?: string;
  resetToCurrent?: boolean;
}

interface SetAppPinModalProps {
  open: boolean;
  isPinSet: boolean;
  description?: string;
  onVerifyCurrent?: (currentPin: string) => Promise<PinActionResult>;
  onSavePin: (newPin: string, currentPin?: string) => Promise<PinActionResult>;
  onClose: () => void;
  onSuccess?: () => void;
}

type ModalStep = 'current' | 'new' | 'confirm' | 'success';

export const SetAppPinModal: React.FC<SetAppPinModalProps> = ({
  open,
  isPinSet,
  description,
  onVerifyCurrent,
  onSavePin,
  onClose,
  onSuccess,
}) => {
  const [modalIsPinSet, setModalIsPinSet] = useState<boolean>(isPinSet);
  const [step, setStep] = useState<ModalStep>(isPinSet ? 'current' : 'new');
  const [digits, setDigits] = useState<string>('');
  const [currentPin, setCurrentPin] = useState<string>('');
  const [newPin, setNewPin] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState<boolean>(false);

  const prevOpenRef = useRef<boolean>(false);
  const submittingRef = useRef<boolean>(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setModalIsPinSet(isPinSet);
      setStep(isPinSet ? 'current' : 'new');
      setDigits('');
      setCurrentPin('');
      setNewPin('');
      setBusy(false);
      setError(null);
      setShake(false);
      submittingRef.current = false;
    }
    prevOpenRef.current = open;
  }, [open, isPinSet]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const triggerShake = useCallback(() => {
    setShake(true);
    setTimeout(() => setShake(false), 380);
  }, []);

  const finishSuccess = useCallback(() => {
    setStep('success');
    setDigits('');
    setCurrentPin('');
    setNewPin('');
    setError(null);
    onSuccess?.();
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      onClose();
    }, 1100);
  }, [onClose, onSuccess]);

  const submitDigits = useCallback(
    async (entered: string) => {
      if (submittingRef.current || entered.length !== 4) return;

      if (step === 'current') {
        if (onVerifyCurrent) {
          submittingRef.current = true;
          setBusy(true);
          setError(null);
          try {
            const res = await onVerifyCurrent(entered);
            if (!res.ok) {
              setDigits('');
              setError(res.error || 'Current PIN is incorrect.');
              triggerShake();
              return;
            }
          } catch {
            setDigits('');
            setError('Could not verify current PIN. Please try again.');
            triggerShake();
            return;
          } finally {
            setBusy(false);
            submittingRef.current = false;
          }
        }
        setCurrentPin(entered);
        setDigits('');
        setError(null);
        setStep('new');
        return;
      }

      if (step === 'new') {
        setNewPin(entered);
        setDigits('');
        setError(null);
        setStep('confirm');
        return;
      }

      if (step === 'confirm') {
        if (entered !== newPin) {
          setDigits('');
          setNewPin('');
          setStep('new');
          setError('PINs did not match. Please enter your new 4-digit PIN again.');
          triggerShake();
          return;
        }
        submittingRef.current = true;
        setBusy(true);
        setError(null);
        try {
          const res = await onSavePin(entered, modalIsPinSet ? currentPin : undefined);
          if (!res.ok) {
            setDigits('');
            setNewPin('');
            if (res.resetToCurrent && modalIsPinSet) {
              setCurrentPin('');
              setStep('current');
            } else {
              setStep('new');
            }
            setError(res.error || 'Could not save App PIN. Please try again.');
            triggerShake();
            return;
          }
          finishSuccess();
        } catch {
          setDigits('');
          setNewPin('');
          setStep('new');
          setError('Could not save App PIN. Please try again.');
          triggerShake();
        } finally {
          setBusy(false);
          submittingRef.current = false;
        }
      }
    },
    [step, onVerifyCurrent, onSavePin, modalIsPinSet, currentPin, newPin, triggerShake, finishSuccess]
  );

  const handleDigit = useCallback(
    (d: string) => {
      if (!open || busy || step === 'success') return;
      setError(null);
      setDigits((prev) => {
        if (prev.length >= 4) return prev;
        const next = `${prev}${d}`;
        if (next.length === 4) {
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(() => {
            void submitDigits(next);
          }, 90);
        }
        return next;
      });
    },
    [open, busy, step, submitDigits]
  );

  const handleBackspace = useCallback(() => {
    if (!open || busy || step === 'success') return;
    setError(null);
    setDigits((prev) => prev.slice(0, -1));
  }, [open, busy, step]);

  const handleClear = useCallback(() => {
    if (!open || busy || step === 'success') return;
    setError(null);
    setDigits('');
  }, [open, busy, step]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (step === 'success') {
        if (e.key === 'Escape' || e.key === 'Enter') {
          e.preventDefault();
          onClose();
        }
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (!busy) onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, step, busy, handleDigit, handleBackspace, onClose]);

  if (!open) return null;

  const totalSteps = modalIsPinSet ? 3 : 2;
  const currentStepNumber =
    step === 'current' ? 1 : step === 'new' ? (modalIsPinSet ? 2 : 1) : modalIsPinSet ? 3 : 2;

  const titleText =
    step === 'success'
      ? modalIsPinSet
        ? 'App PIN Updated'
        : 'App PIN Set'
      : step === 'current'
        ? 'Enter Current PIN'
        : step === 'new'
          ? modalIsPinSet
            ? 'Enter New App PIN'
            : 'Set App PIN'
          : modalIsPinSet
            ? 'Confirm New App PIN'
            : 'Confirm App PIN';

  const subtitleText =
    step === 'success'
      ? 'Your new 4-digit PIN will be required when reopening the app.'
      : step === 'current'
        ? 'Verify your current 4-digit PIN first.'
        : step === 'new'
          ? description || 'Choose a 4-digit PIN to protect this account on reopen.'
          : 'Re-enter your 4-digit PIN to confirm.';

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={titleText}
    >
      <div className="w-full sm:max-w-sm bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl px-5 pt-4 pb-6 shadow-2xl border border-neutral-200 dark:border-neutral-800 text-[#1D0410] dark:text-white">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            {step === 'success' ? 'Done' : `Step ${currentStepNumber} of ${totalSteps}`}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center text-neutral-600 dark:text-neutral-300 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 'success' ? (
          <div className="py-8 flex flex-col items-center text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-bold tracking-tight">{titleText}</h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-[260px] leading-relaxed">
              {subtitleText}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 min-h-[44px] px-8 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold"
            >
              Done
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center">
            <div className="w-12 h-12 rounded-2xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center mb-2.5">
              {step === 'current' ? (
                <KeyRound className="w-5 h-5" />
              ) : (
                <ShieldCheck className="w-5 h-5" />
              )}
            </div>

            <h3 className="text-base font-bold tracking-tight text-center">{titleText}</h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 text-center mt-1 max-w-[260px] leading-relaxed">
              {subtitleText}
            </p>

            {/* Masked PIN dots */}
            <div
              className={`flex items-center justify-center gap-4 mt-5 mb-3 ${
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

            {/* Status / inline error */}
            <div className="min-h-[34px] flex items-center justify-center text-center px-2 mb-2">
              {busy ? (
                <div className="flex items-center gap-2 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                  <Loader2 className="w-4 h-4 animate-spin text-[#1D0410] dark:text-[#C9A227]" />
                  <span>{step === 'current' ? 'Verifying...' : 'Saving PIN...'}</span>
                </div>
              ) : error ? (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}
            </div>

            {/* Numeric Keypad */}
            <div className="w-full max-w-[280px] grid grid-cols-3 gap-2.5">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={busy}
                  onClick={() => handleDigit(d)}
                  className="h-13 min-h-[52px] rounded-2xl bg-neutral-100 dark:bg-[#0A0A0A] hover:bg-neutral-200 dark:hover:bg-[#262626] active:scale-95 border border-neutral-200/80 dark:border-neutral-800 text-xl font-bold tabular-nums transition-all disabled:opacity-40"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                disabled={busy || digits.length === 0}
                onClick={handleClear}
                className="h-13 min-h-[52px] rounded-2xl text-xs font-semibold text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#262626] active:scale-95 transition-all disabled:opacity-30"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDigit('0')}
                className="h-13 min-h-[52px] rounded-2xl bg-neutral-100 dark:bg-[#0A0A0A] hover:bg-neutral-200 dark:hover:bg-[#262626] active:scale-95 border border-neutral-200/80 dark:border-neutral-800 text-xl font-bold tabular-nums transition-all disabled:opacity-40"
              >
                0
              </button>
              <button
                type="button"
                disabled={busy || digits.length === 0}
                onClick={handleBackspace}
                aria-label="Delete digit"
                className="h-13 min-h-[52px] rounded-2xl flex items-center justify-center text-[#1D0410] dark:text-white hover:bg-neutral-100 dark:hover:bg-[#262626] active:scale-95 transition-all disabled:opacity-30"
              >
                <Delete className="w-5 h-5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
