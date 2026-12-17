import React, { useState } from 'react';
import { Smartphone, KeyRound, Users, ArrowRight, AlertCircle } from 'lucide-react';
import { joinParentApp } from '../../services/parentService';
import { ParentSession } from '../../types';
import { AmelinaLogo } from '../common/AmelinaLogo';
import { CONNECTION_ERROR_MESSAGE } from '../../lib/supabase';

interface ParentJoinScreenProps {
  initialPhone?: string;
  initialPin?: string;
  isAddingChild?: boolean;
  onJoined: (session: ParentSession) => void;
  onSwitchToLogin?: () => void;
  onBackToRoleChoice?: () => void;
  onCancelAddChild?: () => void;
}

export const ParentJoinScreen: React.FC<ParentJoinScreenProps> = ({
  initialPhone = '',
  initialPin = '',
  isAddingChild = false,
  onJoined,
  onSwitchToLogin,
  onBackToRoleChoice,
  onCancelAddChild,
}) => {
  const [parentCode, setParentCode] = useState('');
  const [phone, setPhone] = useState(initialPhone);
  const [pin, setPin] = useState(initialPin);
  const [confirmPin, setConfirmPin] = useState(initialPin);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!parentCode.trim()) {
      setError('Please enter your parent code.');
      return;
    }

    if (!phone.trim()) {
      setError('Please enter your phone number.');
      return;
    }

    if (!/^\d{4}$/.test(pin)) {
      setError('PIN must be exactly 4 digits.');
      return;
    }

    if (pin !== confirmPin) {
      setError('PINs do not match. Please verify your 4 digits.');
      return;
    }

    setLoading(true);
    try {
      const result = await joinParentApp({
        code: parentCode.trim(),
        phone: phone.trim(),
        pin: pin.trim(),
      });

      if (result.success && result.session) {
        onJoined(result.session);
      } else {
        setError(result.error || 'Please check the code, phone number and PIN.');
      }
    } catch {
      setError(CONNECTION_ERROR_MESSAGE);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col justify-between p-6 overflow-y-auto bg-white dark:bg-[#1D0410]">
      <div>
        {/* App Branding */}
        <div className="text-center mt-4 mb-6">
          <div className="inline-flex items-center justify-center gap-2 mb-4">
            <AmelinaLogo size="sm" />
            <span className="text-base font-bold tracking-tight text-[#1D0410] dark:text-white">
              Amelina
            </span>
          </div>
          <div className="w-16 h-16 mx-auto mb-3 rounded-2xl bg-[#1D0410] dark:bg-white border border-[#FFFFFF] flex items-center justify-center text-white dark:text-[#1D0410] shadow-sm">
            <Users className="w-8 h-8 stroke-[2]" />
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-[#1D0410] dark:text-white">
            {isAddingChild ? 'Add Another Child' : 'Parent Portal'}
          </h2>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
            {isAddingChild
              ? 'Enter the new parent code with your phone and PIN'
              : 'Amelina · First Time Setup'}
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-white dark:bg-[#2A0719] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1.5">
              Parent Code
            </label>
            <input
              type="text"
              placeholder="e.g. XZJB-CD32"
              value={parentCode}
              onChange={(e) => setParentCode(e.target.value)}
              required
              className="w-full h-12 px-4 text-sm bg-white dark:bg-[#2A0719] text-[#1D0410] dark:text-white rounded-xl border border-neutral-300 dark:border-neutral-700 focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white font-mono uppercase"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1.5">
              Phone Number
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-neutral-400">
                <Smartphone className="w-4 h-4" />
              </div>
              <input
                type="tel"
                inputMode="tel"
                placeholder="+92 300 1234567"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                className="w-full h-12 pl-10 pr-4 text-sm bg-white dark:bg-[#2A0719] text-[#1D0410] dark:text-white rounded-xl border border-neutral-300 dark:border-neutral-700 focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white font-mono tracking-wide"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1.5">
                {isAddingChild ? '4-Digit PIN' : 'Set 4-Digit PIN'}
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-neutral-400">
                  <KeyRound className="w-4 h-4" />
                </div>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="••••"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  required
                  className="w-full h-12 pl-9 pr-3 text-center text-lg font-mono tracking-widest bg-white dark:bg-[#2A0719] text-[#1D0410] dark:text-white rounded-xl border border-neutral-300 dark:border-neutral-700 focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1.5">
                Confirm PIN
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                placeholder="••••"
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                required
                className="w-full h-12 px-3 text-center text-lg font-mono tracking-widest bg-white dark:bg-[#2A0719] text-[#1D0410] dark:text-white rounded-xl border border-neutral-300 dark:border-neutral-700 focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full h-13 mt-3 rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 active:scale-[0.98] text-white dark:text-[#1D0410] border border-[#FFFFFF] font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-all disabled:opacity-50 ios-active"
          >
            {loading ? (
              <span>Linking Account...</span>
            ) : (
              <>
                <span>{isAddingChild ? 'Link Child' : 'Link & Enter App'}</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>
      </div>

      <div className="mt-8 text-center pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-1">
        {isAddingChild && onCancelAddChild ? (
          <button
            type="button"
            onClick={onCancelAddChild}
            className="text-sm font-semibold text-[#1D0410] dark:text-white hover:underline min-h-[44px] inline-flex items-center"
          >
            Back to Home
          </button>
        ) : (
          <>
            {onSwitchToLogin && (
              <div>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Already joined this school?
                </p>
                <button
                  type="button"
                  onClick={onSwitchToLogin}
                  className="mt-1 text-sm font-semibold text-[#1D0410] dark:text-white hover:underline min-h-[44px] inline-flex items-center"
                >
                  Sign in with your 4-digit PIN
                </button>
              </div>
            )}
            {onBackToRoleChoice && (
              <div>
                <button
                  type="button"
                  onClick={onBackToRoleChoice}
                  className="text-xs font-semibold text-neutral-500 hover:text-[#1D0410] dark:text-neutral-400 dark:hover:text-white transition-colors min-h-[44px] inline-flex items-center"
                >
                  Back to role choice
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
