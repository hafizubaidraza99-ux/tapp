import React from 'react';
import { GraduationCap, Users, Building2, ArrowRight } from 'lucide-react';
import { AmelinaLogo } from '../common/AmelinaLogo';
import { ThemeToggleButton } from '../common/ThemeToggleButton';

interface RoleChoiceScreenProps {
  onSelectTeacher: () => void;
  onSelectParent: () => void;
  onSelectHead: () => void;
}

export const RoleChoiceScreen: React.FC<RoleChoiceScreenProps> = ({
  onSelectTeacher,
  onSelectParent,
  onSelectHead,
}) => {
  return (
    <div className="relative flex-1 flex flex-col justify-center p-6 overflow-y-auto bg-white dark:bg-[#0A0A0A]">
      <div className="absolute top-4 right-4 z-10">
        <ThemeToggleButton variant="icon" />
      </div>
      <div className="text-center mb-8">
        <div className="flex justify-center mb-4">
          <AmelinaLogo size="lg" />
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-[#1D0410] dark:text-white">
          Amelina
        </h1>
        <p className="text-base font-semibold text-[#1D0410] dark:text-white mt-4">
          Who is using the app?
        </p>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
          Choose your role to continue
        </p>
      </div>

      <div className="space-y-3.5">
        <button
          type="button"
          onClick={onSelectTeacher}
          className="w-full min-h-[76px] p-4 rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] shadow-sm flex items-center justify-between gap-3 transition-all active:scale-[0.98] ios-active"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-white/15 dark:bg-[#0A0A0A]/10 flex items-center justify-center shrink-0">
              <GraduationCap className="w-6 h-6 stroke-[2]" />
            </div>
            <div className="text-left min-w-0">
              <span className="text-base font-bold block tracking-tight">
                I am a Teacher
              </span>
              <span className="text-xs text-neutral-300 dark:text-neutral-600 block">
                Mark attendance & view timetable
              </span>
            </div>
          </div>
          <ArrowRight className="w-5 h-5 shrink-0" />
        </button>

        <button
          type="button"
          onClick={onSelectParent}
          className="w-full min-h-[76px] p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] hover:bg-neutral-50 dark:hover:bg-[#262626] text-[#1D0410] dark:text-white border border-neutral-300 dark:border-neutral-700 hover:border-[#1D0410] dark:hover:border-white shadow-sm flex items-center justify-between gap-3 transition-all active:scale-[0.98] ios-active"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white flex items-center justify-center shrink-0">
              <Users className="w-6 h-6 stroke-[2]" />
            </div>
            <div className="text-left min-w-0">
              <span className="text-base font-bold block tracking-tight">
                I am a Parent
              </span>
              <span className="text-xs text-neutral-500 dark:text-neutral-400 block">
                Check your child's school attendance
              </span>
            </div>
          </div>
          <ArrowRight className="w-5 h-5 shrink-0 text-neutral-500 dark:text-neutral-400" />
        </button>

        <button
          type="button"
          onClick={onSelectHead}
          className="w-full min-h-[76px] p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] hover:bg-neutral-50 dark:hover:bg-[#262626] text-[#1D0410] dark:text-white border border-[#C9A227]/60 hover:border-[#C9A227] shadow-sm flex items-center justify-between gap-3 transition-all active:scale-[0.98] ios-active"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
              <Building2 className="w-6 h-6 stroke-[2]" />
            </div>
            <div className="text-left min-w-0">
              <span className="text-base font-bold block tracking-tight">
                Head / Principal
              </span>
              <span className="text-xs text-neutral-500 dark:text-neutral-400 block">
                Manage school, staff, fees & settings
              </span>
            </div>
          </div>
          <ArrowRight className="w-5 h-5 shrink-0 text-[#C9A227]" />
        </button>
      </div>
    </div>
  );
};
