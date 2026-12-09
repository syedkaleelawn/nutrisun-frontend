const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function formatDateDDMMYYYY(value?: string | null, fallback = '—'): string {
  if (!value) return fallback;
  const trimmed = String(value).trim();
  if (ISO_DATE_ONLY.test(trimmed)) {
    const [year, month, day] = trimmed.split('-');
    return `${day}-${month}-${year}`;
  }

  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return trimmed;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.day}-${values.month}-${values.year}`;
}

export function formatDateTimeDDMMYYYY(value?: string | null, fallback = '—'): string {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return formatDateDDMMYYYY(value, fallback);
  const time = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
  return `${formatDateDDMMYYYY(value, fallback)} ${time}`;
}
