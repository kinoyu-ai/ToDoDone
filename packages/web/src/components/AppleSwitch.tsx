import React from 'react';

interface AppleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}

export function AppleSwitch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
}: AppleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className="relative inline-flex h-[31px] w-[51px] shrink-0 cursor-pointer items-center rounded-full p-[2px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45"
      style={{
        backgroundColor: checked ? 'var(--done-bright)' : 'var(--bg-subtle)',
      }}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none block h-[27px] w-[27px] rounded-full bg-white transition-transform duration-200"
        style={{
          transform: checked ? 'translateX(20px)' : 'translateX(0px)',
          boxShadow: '0 2px 6px rgba(0, 0, 0, 0.18), 0 0.5px 1px rgba(0, 0, 0, 0.12)',
        }}
      />
    </button>
  );
}
