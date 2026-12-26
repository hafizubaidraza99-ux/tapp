import React from 'react';

interface AmelinaLogoProps {
  size?: 'sm' | 'lg';
}

export const AmelinaLogo: React.FC<AmelinaLogoProps> = ({ size = 'sm' }) => {
  const boxClass =
    size === 'lg'
      ? 'w-12 h-12 rounded-2xl'
      : 'w-7 h-7 rounded-lg';
  const iconClass = size === 'lg' ? 'w-6 h-6' : 'w-4 h-4';

  return (
    <div
      className={`${boxClass} bg-[#1D0410] dark:bg-[#111111] border border-[#FFFFFF] flex items-center justify-center shrink-0 shadow-sm`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#C9A227"
        strokeWidth={3.2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={iconClass}
      >
        <polyline points="20 6 9 17 4 12" />
      </svg>
    </div>
  );
};
