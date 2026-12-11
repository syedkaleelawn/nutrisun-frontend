'use client';

import React, { useEffect, useState } from 'react';
import { Calendar } from 'lucide-react';
import { formatDateDDMMYYYY } from '@/lib/date';

type DateInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>;

function parseDisplayDate(value: string): string | null {
  const match = value.trim().match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;

  const [, day, month, year] = match;
  const iso = `${year}-${month}-${day}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== Number(year) ||
    parsed.getUTCMonth() + 1 !== Number(month) ||
    parsed.getUTCDate() !== Number(day)
  ) {
    return null;
  }
  return iso;
}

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
  const [displayValue, setDisplayValue] = useState(() => formatDateDDMMYYYY(isoValue, ''));

  useEffect(() => {
    setDisplayValue(formatDateDDMMYYYY(isoValue, ''));
  }, [isoValue]);

  const commitDisplayValue = () => {
    if (!displayValue.trim() && !required) {
      onChange?.({
        target: { value: '' },
        currentTarget: { value: '' },
      } as React.ChangeEvent<HTMLInputElement>);
      return;
    }

    const parsed = parseDisplayDate(displayValue);
    const withinRange = parsed && (!min || parsed >= String(min)) && (!max || parsed <= String(max));
    if (!withinRange) {
      setDisplayValue(formatDateDDMMYYYY(isoValue, ''));
      return;
    }

    onChange?.({
      target: { value: parsed },
      currentTarget: { value: parsed },
    } as React.ChangeEvent<HTMLInputElement>);
  };

  return (
    <span className="relative block">
      <input
        {...props}
        type="text"
        inputMode="numeric"
        value={displayValue}
        disabled={disabled}
        required={required}
        placeholder="DD-MM-YYYY"
        aria-label={props['aria-label'] || 'Date in DD-MM-YYYY format'}
        onChange={(event) => {
          const next = event.target.value.replace(/[^\d-]/g, '').slice(0, 10);
          setDisplayValue(next);
        }}
        onBlur={commitDisplayValue}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commitDisplayValue();
          }
        }}
        className={`${className} pr-11`}
      />
      <span className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-[#741B22]">
        <Calendar className="h-4 w-4 pointer-events-none" aria-hidden="true" />
        <input
          type="date"
          value={isoValue}
          onChange={onChange}
          min={min}
          max={max}
          required={required}
          disabled={disabled}
          aria-label="Open date picker"
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        />
      </span>
    </span>
  );
}
