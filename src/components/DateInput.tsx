'use client';

import React from 'react';
import { formatDateDDMMYYYY } from '@/lib/date';

type DateInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>;

export default function DateInput({
  value,
  className = '',
  onChange,
  min,
  max,
  required,
  disabled,
  ...props
}: DateInputProps) {
  const isoValue = typeof value === 'string' ? value : '';
  const displayValue = formatDateDDMMYYYY(isoValue, '');

  return (
    <span className="relative block">
      <input
        type="text"
        value={displayValue}
        readOnly
        tabIndex={-1}
        aria-hidden="true"
        placeholder="DD-MM-YYYY"
        className={className}
      />
      <input
        {...props}
        type="date"
        value={isoValue}
        onChange={onChange}
        min={min}
        max={max}
        required={required}
        disabled={disabled}
        aria-label={props['aria-label'] || 'Choose date in DD-MM-YYYY format'}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
    </span>
  );
}
