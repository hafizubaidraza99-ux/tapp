import React from 'react';

interface AccountAvatarButtonProps {
  name: string;
  schoolName?: string;
  role: 'teacher' | 'parent' | 'head';
  onClick: () => void;
}

function getButtonLabel(
  name: string,
  schoolName: string | undefined,
  role: 'teacher' | 'parent' | 'head'
): string {
  const trimmed = (name || '').trim();
  const isUnknownOrPhone =
    !trimmed ||
    trimmed.toLowerCase() === 'parent' ||
    trimmed.toLowerCase() === 'teacher' ||
    /^\+?[\d\s\-()]+$/.test(trimmed);

  if (!isUnknownOrPhone) {
    const firstWord = trimmed.split(/\s+/)[0];
    if (firstWord) {
      return firstWord;
    }
  }

  const trimmedSchool = (schoolName || '').trim();
  if (trimmedSchool) {
    return trimmedSchool.charAt(0).toUpperCase();
  }

  return role === 'teacher' ? 'T' : role === 'head' ? 'P' : 'P';
}

export const AccountAvatarButton: React.FC<AccountAvatarButtonProps> = ({
  name,
  schoolName,
  role,
  onClick,
}) => {
  const label = getButtonLabel(name, schoolName, role);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Accounts"
      className="min-w-[44px] max-w-[84px] h-11 px-2.5 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-bold text-xs flex items-center justify-center shrink-0 transition-colors shadow-sm"
    >
      <span className="truncate">{label}</span>
    </button>
  );
};
