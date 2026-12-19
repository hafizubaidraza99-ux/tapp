import React from 'react';

interface AccountAvatarButtonProps {
  name: string;
  role: 'teacher' | 'parent';
  onClick: () => void;
}

export const AccountAvatarButton: React.FC<AccountAvatarButtonProps> = ({
  name,
  role,
  onClick,
}) => {
  const trimmed = (name || '').trim();
  const initial = trimmed ? trimmed.charAt(0).toUpperCase() : role === 'teacher' ? 'T' : 'P';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Accounts"
      className="w-11 h-11 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#1D0410] border border-[#FFFFFF] font-bold text-sm flex items-center justify-center shrink-0 transition-colors shadow-sm"
    >
      {initial}
    </button>
  );
};
