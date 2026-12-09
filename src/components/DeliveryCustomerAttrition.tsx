'use client';

import { formatDateDDMMYYYY } from '@/lib/date';

import React, { useEffect, useMemo, useState } from 'react';
import { CustomerAttritionItem, deliveryApi } from '@/lib/api';
import { Loader2, RefreshCw, UserMinus } from 'lucide-react';

const MONTHS = [
  { value: 1, label: 'January' }, { value: 2, label: 'February' }, { value: 3, label: 'March' },
  { value: 4, label: 'April' }, { value: 5, label: 'May' }, { value: 6, label: 'June' },
  { value: 7, label: 'July' }, { value: 8, label: 'August' }, { value: 9, label: 'September' },
  { value: 10, label: 'October' }, { value: 11, label: 'November' }, { value: 12, label: 'December' },
];

function currentIndiaPeriod() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { year: Number(values.year), month: Number(values.month) };
}

export default function DeliveryCustomerAttrition() {
  const current = useMemo(currentIndiaPeriod, []);
  const [year, setYear] = useState(current.year);
  const [month, setMonth] = useState(current.month);
  const [customers, setCustomers] = useState<CustomerAttritionItem[]>([]);
  const [followingMonth, setFollowingMonth] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const years = useMemo(
    () => Array.from({ length: Math.max(1, current.year - 2024 + 1) }, (_, index) => current.year - index),
    [current.year]
  );
  const selectedMonth = `${year}-${String(month).padStart(2, '0')}`;

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await deliveryApi.getCustomerAttrition(selectedMonth);
      setCustomers(Array.isArray(response.data.customers) ? response.data.customers : []);
      setFollowingMonth(response.data.following_month || '');
    } catch (err: unknown) {
      const apiError = err as { response?: { data?: { error?: string } } };
      setCustomers([]);
      setFollowingMonth('');
      setError(apiError.response?.data?.error || 'Unable to load customer attrition for the selected month.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    deliveryApi.getCustomerAttrition(selectedMonth)
      .then((response) => {
        if (!active) return;
        setCustomers(Array.isArray(response.data.customers) ? response.data.customers : []);
        setFollowingMonth(response.data.following_month || '');
      })
      .catch((err: unknown) => {
        if (!active) return;
        const apiError = err as { response?: { data?: { error?: string } } };
        setCustomers([]);
        setFollowingMonth('');
        setError(apiError.response?.data?.error || 'Unable to load customer attrition for the selected month.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [selectedMonth]);

  return (
    <section className="glass-card rounded-3xl border border-[#B0BE8C]/40 p-4 sm:p-6 shadow-sm space-y-4">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl sm:text-2xl font-semibold text-[#22222B]">
            <UserMinus className="h-6 w-6 text-[#741B22]" />
            Customer Attrition
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-500">
            Customers who received at least one meal in {selectedMonth}, but have no meals scheduled in {followingMonth || 'the following month'}.
          </p>
        </div>
        <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 w-full lg:w-auto">
          <label className="text-xs text-slate-600 space-y-1">
            <span className="block">Month</span>
            <select value={month} onChange={(event) => setMonth(Number(event.target.value))}
              className="w-full min-h-[44px] rounded-xl border border-[#B0BE8C]/50 bg-white px-3 text-sm">
              {MONTHS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-600 space-y-1">
            <span className="block">Year</span>
            <select value={year} onChange={(event) => setYear(Number(event.target.value))}
              className="w-full min-h-[44px] rounded-xl border border-[#B0BE8C]/50 bg-white px-3 text-sm">
              {years.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
          <button type="button" onClick={load} disabled={loading} aria-label="Refresh customer attrition"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-[#B0BE8C]/50 bg-white grid place-items-center hover:bg-[#B0BE8C]/15 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 text-[#741B22] ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-[#B0BE8C]/25 pt-3">
        <span className="text-xs text-slate-500">Selected period: {MONTHS[month - 1]?.label} {year}</span>
        <span className="text-xs text-slate-500">{customers.length} Customer{customers.length === 1 ? '' : 's'}</span>
      </div>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-[#B0BE8C]/40 p-10 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-[#741B22]" /> Loading customer attrition…
        </div>
      ) : customers.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl border border-[#B0BE8C]/30">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-b border-[#B0BE8C]/30 bg-[#F3F5F4] text-[10px] text-[#22222B]">
              <tr>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Phone</th>
                <th className="px-4 py-3">Address</th>
                <th className="px-4 py-3">Last Meal Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.map((customer) => (
                <tr key={customer.customer_id} className="transition-colors hover:bg-slate-50">
                  <td className="px-4 py-3 text-[#22222B]">{customer.customer_name}</td>
                  <td className="px-4 py-3 text-slate-600">{customer.customer_phone}</td>
                  <td className="max-w-sm px-4 py-3 text-slate-600">{customer.customer_address || 'Not recorded'}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-700">{formatDateDDMMYYYY(customer.last_meal_date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-[#B0BE8C]/40 p-10 text-center text-xs text-slate-400">
          No customer attrition found for {MONTHS[month - 1]?.label} {year}.
        </div>
      )}
    </section>
  );
}
