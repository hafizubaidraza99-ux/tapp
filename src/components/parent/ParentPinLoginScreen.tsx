import React, { useState, useEffect } from 'react';
import { Delete, ArrowRight, AlertCircle, Users, School as SchoolIcon } from 'lucide-react';
import {
  loginParentWithPinById,
  loginParentWithPin,
  saveRememberedParent,
} from '../../services/parentService';
import {
  getSavedSchoolName,
  getSchoolDetails,
  isGenericSchoolName,
  saveSchoolName,
} from '../../services/schoolService';
import { ParentSession, RememberedParent } from '../../types';
import { AmelinaLogo } from '../common/AmelinaLogo';
import { CONNECTION_ERROR_MESSAGE, isConnectionError } from '../../lib/supabase';

interface ParentPinLoginScreenProps {
  rememberedParent: RememberedParent | null;
  onLoggedIn: (session: ParentSession) => void;
  onSwitchToJoin: () => void;
  onBackToRoleChoice: () => void;
}

export const ParentPinLoginScreen: React.FC<ParentPinLoginScreenProps> = ({
  rememberedParent,
  onLoggedIn,
  onSwitchToJoin,
  onBackToRoleChoice,
}) => {
  const [pin, setPin] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<string | null>(null);
  const [displaySchoolName, setDisplaySchoolName] = useState<string>(() => {
    if (!rememberedParent) return 'School';
    if (!isGenericSchoolName(rememberedParent.school_name)) {
      return rememberedParent.school_name;
    }
    return getSavedSchoolName(rememberedParent.school_id) || 'School';
  });

  const attemptedSchoolIdsRef = React.useRef<Set<string>>(new Set());
  const rememberedParentRef = React.useRef(rememberedParent);
  rememberedParentRef.current = rememberedParent;
  const rememberedParentId = rememberedParent?.parent_id || '';
  const rememberedSchoolId = rememberedParent?.school_id || '';
  const rememberedSchoolName = rememberedParent?.school_name || '';

  useEffect(() => {
    const currentParent = rememberedParentRef.current;
    if (!currentParent || !rememberedParentId) {
      setDisplaySchoolName('School');
      return;
    }
    const immediate = !isGenericSchoolName(rememberedSchoolName)
      ? rememberedSchoolName.trim()
      : getSavedSchoolName(rememberedSchoolId) || '';
    if (immediate) {
      setDisplaySchoolName(immediate);
      return;
    }
    setDisplaySchoolName('School');
    if (!rememberedSchoolId || attemptedSchoolIdsRef.current.has(rememberedSchoolId)) {
      return;
    }
    attemptedSchoolIdsRef.current.add(rememberedSchoolId);
    let cancelled = false;
    void getSchoolDetails(rememberedSchoolId, { force: true })
      .then((details) => {
        if (cancelled) return;
        const resolved = String(details?.school?.name ?? '').trim();
        if (resolved && !isGenericSchoolName(resolved)) {
          saveSchoolName(rememberedSchoolId, resolved);
          setDisplaySchoolName(resolved);
          const latest = rememberedParentRef.current;
          if (latest && latest.parent_id === rememberedParentId) {
            saveRememberedParent({ ...latest, school_name: resolved });
          }
        }
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [rememberedParentId, rememberedSchoolId, rememberedSchoolName]);

  const isLocked = lockedUntil ? new Date(lockedUntil).getTime() > Date.now() : false;

  useEffect(() => {
    if (!lockedUntil) return;

    const checkLockStatus = () => {
      const lockTime = new Date(lockedUntil).getTime();
      if (!isNaN(lockTime) && Date.now() >= lockTime) {
        setLockedUntil(null);
        setError(null);
      }
    };

    const interval = setInterval(checkLockStatus, 10000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkLockStatus();
      }
    };

    const handleFocus = () => {
      checkLockStatus();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, [lockedUntil]);

  const handleKeypadPress = (digit: string) => {
    if (isLocked) return;
    if (pin.length < 4) {
      const nextPin = pin + digit;
      setPin(nextPin);
      if (nextPin.length === 4) {
        executeLogin(nextPin);
      }
    }
  };

  const handleBackspace = () => {
    if (isLocked) return;
    setPin((prev) => prev.slice(0, -1));
  };

  const executeLogin = async (pinToUse: string) => {
    setError(null);
    if (pinToUse.length !== 4) {
      setError('Please enter all 4 digits of your PIN.');
      return;
    }

    if (!rememberedParent && !phone.trim()) {
      setError('Please enter your phone number.');
      return;
    }

    setLoading(true);
    try {
      const res = rememberedParent
        ? await loginParentWithPinById(rememberedParent.parent_id, pinToUse)
        : await loginParentWithPin(phone, pinToUse);

      if (res.success && res.session) {
        onLoggedIn(res.session);
      } else {
        if (res.reason === 'locked') {
          setLockedUntil(res.lockedUntil || null);
        }
        setError(res.error || 'Wrong PIN.');
      }
    } catch (err: any) {
      setError(isConnectionError(err) ? CONNECTION_ERROR_MESSAGE : 'Wrong PIN.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.length === 4 && !isLocked) {
      executeLogin(pin);
    }
  };

  return (
    <div className="flex-1 flex flex-col justify-between p-6 overflow-y-auto bg-white dark:bg-[#0A0A0A]">
      <div>
        {/* Brand Header */}
        <div className="text-center mt-2 mb-4">
          <div className="inline-flex items-center justify-center gap-2">
            <AmelinaLogo size="sm" />
            <span className="text-base font-bold tracking-tight text-[#1D0410] dark:text-white">
              Amelina
            </span>
          </div>
        </div>

        {/* Header Branding */}
        {rememberedParent ? (
          <div className="text-center mb-6">
            <div className="w-16 h-16 mx-auto mb-3 rounded-2xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] flex items-center justify-center shadow-sm">
              <Users className="w-8 h-8 stroke-[2]" />
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-[#1D0410] dark:text-white">
              Parent Portal
            </h2>
            <div className="flex items-center justify-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              <SchoolIcon className="w-3.5 h-3.5" />
              <span>{displaySchoolName}</span>
            </div>
          </div>
        ) : (
          <div className="text-center mb-6">
            <div className="w-16 h-16 mx-auto mb-3 rounded-2xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] flex items-center justify-center shadow-sm">
              <Users className="w-8 h-8 stroke-[2]" />
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-[#1D0410] dark:text-white">
              Parent Sign In
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              Enter your phone number and 4-digit PIN
            </p>
          </div>
        )}

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {!rememberedParent && (
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1.5">
                Phone number
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. 03001234567"
                disabled={isLocked}
                className="w-full h-12 px-4 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white shadow-sm"
              />
            </div>
          )}

          {/* 4-Digit Passcode Circles */}
          <div className="py-2 text-center">
            <span className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-3 block">
              Enter your 4-digit PIN
            </span>
            <div className="flex items-center justify-center gap-4">
              {[0, 1, 2, 3].map((index) => {
                const isFilled = pin.length > index;
                return (
                  <div
                    key={index}
                    className={`w-4 h-4 rounded-full transition-all duration-200 ${
                      isFilled
                        ? 'bg-[#1D0410] dark:bg-white scale-110 shadow-sm'
                        : 'border-2 border-neutral-300 dark:border-neutral-700 bg-transparent'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          {/* iOS Style Numeric Keypad */}
          <div className={`max-w-[280px] mx-auto grid grid-cols-3 gap-3 pt-2 ${isLocked ? 'opacity-50 pointer-events-none' : ''}`}>
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleKeypadPress(digit)}
                disabled={isLocked}
                className="h-14 rounded-2xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white text-xl font-semibold shadow-sm border border-neutral-200 dark:border-neutral-800 active:scale-95 active:bg-neutral-100 dark:active:bg-[#262626] transition-all flex items-center justify-center min-h-[44px] min-w-[44px]"
              >
                {digit}
              </button>
            ))}
            <div />
            <button
              key="0"
              type="button"
              onClick={() => handleKeypadPress('0')}
              disabled={isLocked}
              className="h-14 rounded-2xl bg-white dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white text-xl font-semibold shadow-sm border border-neutral-200 dark:border-neutral-800 active:scale-95 active:bg-neutral-100 dark:active:bg-[#262626] transition-all flex items-center justify-center min-h-[44px] min-w-[44px]"
            >
              0
            </button>
            <button
              type="button"
              onClick={handleBackspace}
              disabled={pin.length === 0 || isLocked}
              className="h-14 rounded-2xl bg-neutral-100 dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-300 active:scale-95 transition-all flex items-center justify-center disabled:opacity-30 min-h-[44px] min-w-[44px]"
            >
              <Delete className="w-5 h-5 stroke-[2]" />
            </button>
          </div>

          <button
            type="submit"
            disabled={pin.length !== 4 || isLocked}
            className="w-full h-12 mt-2 rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 active:scale-[0.98] text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-all disabled:opacity-50 ios-active"
          >
            {loading ? (
              <span>Verifying PIN...</span>
            ) : (
              <>
                <span>Sign In</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>
      </div>

      <div className="mt-6 text-center pt-3 border-t border-neutral-200 dark:border-neutral-800 flex flex-col items-center">
        {!rememberedParent && (
          <button
            type="button"
            onClick={onSwitchToJoin}
            className="text-xs font-semibold text-[#1D0410] dark:text-white hover:underline min-h-[44px] inline-flex items-center"
          >
            Join with parent code
          </button>
        )}
        <button
          type="button"
          onClick={onBackToRoleChoice}
          className="text-xs font-semibold text-neutral-500 hover:text-[#1D0410] dark:text-neutral-400 dark:hover:text-white transition-colors min-h-[44px] inline-flex items-center"
        >
          {rememberedParent ? 'Not you? Back to role choice' : 'Back to role choice'}
        </button>
      </div>
    </div>
  );
};
