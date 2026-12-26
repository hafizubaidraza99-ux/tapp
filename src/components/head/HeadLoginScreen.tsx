import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Building2,
  Eye,
  EyeOff,
  AlertCircle,
  Loader2,
  Lock,
  Mail,
} from 'lucide-react';
import { AmelinaLogo } from '../common/AmelinaLogo';
import { HeadSession } from '../../types';
import { getRememberedHeadEmail, headLogin } from '../../services/headService';

interface HeadLoginScreenProps {
  onLoggedIn: (session: HeadSession) => void;
  onBackToRoleChoice: () => void;
}

export const HeadLoginScreen: React.FC<HeadLoginScreenProps> = ({
  onLoggedIn,
  onBackToRoleChoice,
}) => {
  const [email, setEmail] = useState<string>(() => getRememberedHeadEmail());
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [notDeployed, setNotDeployed] = useState<boolean>(false);

  // Never leave password lingering in component state on unmount
  useEffect(() => {
    return () => {
      setPassword('');
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setError('Please enter your email address and password.');
      setNotDeployed(false);
      return;
    }

    setLoading(true);
    setError(null);
    setNotDeployed(false);

    const passwordToSend = password;
    try {
      const res = await headLogin(cleanEmail, passwordToSend);
      if (res.ok && res.data) {
        setPassword('');
        onLoggedIn(res.data);
      } else {
        setNotDeployed(Boolean(res.notDeployed));
        setError(res.error || 'Incorrect email or password. Please try again.');
      }
    } catch {
      setError('Could not sign in right now. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-white dark:bg-[#0A0A0A] overflow-y-auto">
      <div className="shrink-0 px-4 pt-3 pb-2 flex items-center">
        <button
          type="button"
          onClick={onBackToRoleChoice}
          aria-label="Back to roles"
          className="min-h-[44px] px-2 -ml-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 text-[#1D0410] dark:text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>
      </div>

      <div className="flex-1 flex flex-col justify-center px-6 pb-8">
        <div className="text-center mb-6">
          <div className="flex justify-center mb-3">
            <AmelinaLogo size="lg" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] text-xs font-semibold mb-3">
            <Building2 className="w-3.5 h-3.5" />
            <span>Head / Principal</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1D0410] dark:text-white">
            Principal Sign In
          </h1>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
            Use your school dashboard email and password
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="head-email"
              className="block text-xs font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-300"
            >
              Email
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="head-email"
                type="email"
                autoComplete="email"
                inputMode="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="principal@school.com"
                disabled={loading}
                className="w-full min-h-[48px] h-12 pl-10 pr-4 rounded-2xl bg-neutral-50 dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white placeholder:text-neutral-400 border border-neutral-300 dark:border-neutral-700 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-[#C9A227] disabled:opacity-60"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="head-password"
              className="block text-xs font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-300"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="head-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Enter your password"
                disabled={loading}
                className="w-full min-h-[48px] h-12 pl-10 pr-12 rounded-2xl bg-neutral-50 dark:bg-[#1A1A1A] text-[#1D0410] dark:text-white placeholder:text-neutral-400 border border-neutral-300 dark:border-neutral-700 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-[#C9A227] disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="w-11 h-11 absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-neutral-500 dark:text-neutral-300 hover:text-[#1D0410] dark:hover:text-white rounded-xl"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className={`p-3.5 rounded-2xl border text-xs flex items-start gap-2.5 leading-relaxed ${
                notDeployed
                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                  : 'bg-rose-50 dark:bg-rose-950/30 border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200'
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading || !email.trim() || !password}
            className="w-full min-h-[52px] h-[52px] rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98] disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Signing in...</span>
              </>
            ) : (
              <span>Sign In as Principal</span>
            )}
          </button>

          <p className="text-[11px] text-center text-neutral-500 dark:text-neutral-400 leading-relaxed pt-1">
            Your password is verified securely on the school server and is never stored on this device.
          </p>
        </form>
      </div>
    </div>
  );
};
