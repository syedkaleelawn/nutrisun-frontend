'use client';

import DateInput from '@/components/DateInput';

import { formatDateDDMMYYYY, formatDateTimeDDMMYYYY } from '@/lib/date';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import QRCode from 'qrcode';
import { useAuth } from '@/context/AuthContext';
import { useRouter } from 'next/navigation';
import CustomerInstructionsModal from '@/components/CustomerInstructionsModal';
import { PAYMENT_CONFIG } from '@/config/payment';
import {
  customerApi,
  UserSubscription,
  SubscriptionPlan,
  DailyMealLog,
  MealSlot,
  ServiceRequest,
} from '@/lib/api';
import {
  Coffee,
  Utensils,
  Moon,
  Clock,
  Sparkles,
  CreditCard,
  SkipForward,
  MapPin,
  RefreshCw,
  Info,
  Check,
  CheckCircle2,
  Copy,
  Download,
  X,
  AlertCircle,
} from 'lucide-react';

function isMealCompleted(meal: DailyMealLog): boolean {
  if (meal.status !== 'TAKE') return false;

  const now = new Date();
  const todayIST = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (meal.date < todayIST) return true;
  if (meal.date > todayIST) return false;

  const hourPart = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hourCycle: 'h23',
  })
    .formatToParts(now)
    .find((part) => part.type === 'hour');
  const hourIST = Number(hourPart?.value ?? '0');
  const completionHour =
    meal.meal_slot === 'breakfast' ? 9 : meal.meal_slot === 'lunch' ? 15 : 21;

  return hourIST >= completionHour;
}

type PendingUpiReturn = {
  subscriptionId: number;
  startedAt: number;
  userId: string;
};

const UPI_RETURN_STORAGE_KEY = 'nutrisun:pending-upi-return';
const UPI_RETURN_EXPIRY_MS = 24 * 60 * 60 * 1000;

export default function CustomerDashboard() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();

  // Active Tab
  const [activeTab, setActiveTab] = useState<'overview' | 'plans' | 'schedule' | 'requests'>('overview');

  // Data states
  const [subscriptions, setSubscriptions] = useState<UserSubscription[]>([]);
  const [availablePlans, setAvailablePlans] = useState<SubscriptionPlan[]>([]);
  const [meals, setMeals] = useState<DailyMealLog[]>([]);
  const [additionDate, setAdditionDate] = useState('');
  const [additionSlot, setAdditionSlot] = useState<MealSlot>('breakfast');
  const [additionQuantity, setAdditionQuantity] = useState('1');
  const [addingMeals, setAddingMeals] = useState(false);
  const [additionError, setAdditionError] = useState('');
  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [notification, setNotification] = useState<string | null>(null);

  // Filter and Meal Selection states
  const [planFilter, setPlanFilter] = useState<'all' | 'weekly' | 'monthly'>('all');
  const [chosenMealOption, setChosenMealOption] = useState<string>('');
  const currentISTDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const purchaseMinStartDate = useMemo(() => {
    const date = new Date(`${currentISTDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
  }, [currentISTDate]);
  const purchaseMaxStartDate = useMemo(() => {
    const date = new Date(`${currentISTDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 7);
    return date.toISOString().slice(0, 10);
  }, [currentISTDate]);
  const [scheduleYear, setScheduleYear] = useState<number>(() => Number(currentISTDate.slice(0, 4)));
  const [scheduleMonth, setScheduleMonth] = useState<number>(() => Number(currentISTDate.slice(5, 7)));

  // "Buy Plan" & Payment Modal state
  const [selectedPlanToBuy, setSelectedPlanToBuy] = useState<SubscriptionPlan | null>(null);
  const [purchaseQuantityInput, setPurchaseQuantityInput] = useState('1');
  const purchaseQuantity = Math.min(5, Math.max(1, Number.parseInt(purchaseQuantityInput, 10) || 1));
  const [buying, setBuying] = useState(false);
  const [mealStartDates, setMealStartDates] = useState<Record<string, string>>({});
  const [purchaseSuccessData, setPurchaseSuccessData] = useState<{
    subscription_id: number;
    plan_name: string;
    quantity: number;
    amount: number;
    upi_id: string;
    payee_name: string;
    account_holder?: string;
    qr_asset_path?: string;
    instruction?: string;
    upi_url?: string;
    status: string;
    reused_order?: boolean;
    payment_reported?: boolean;
    created_at?: string;
    expires_at?: string;
  } | null>(null);

  // Payment confirmation states
  const [activePaymentModalSub, setActivePaymentModalSub] = useState<UserSubscription | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [confirmingPayment, setConfirmingPayment] = useState(false);
  const [confirmedPaymentSubIds, setConfirmedPaymentSubIds] = useState<number[]>([]);
  const [dynamicQrUrl, setDynamicQrUrl] = useState<string>('');
  const [pendingUpiReturn, setPendingUpiReturn] = useState<PendingUpiReturn | null>(null);
  const [showUpiReturnReminder, setShowUpiReturnReminder] = useState(false);
  const upiHandoffStartedAtRef = useRef<number | null>(null);

  // Single meal-cancellation action
  const [showCancelMealsModal, setShowCancelMealsModal] = useState(false);
  const [cancellationDate, setCancellationDate] = useState(currentISTDate);
  const [cancellationMealSlot, setCancellationMealSlot] = useState<'breakfast' | 'lunch' | 'dinner'>('breakfast');
  const [mealsToSkip, setMealsToSkip] = useState<DailyMealLog[]>([]);
  const [skipQuantity, setSkipQuantity] = useState(1);
  const [submittingSkip, setSubmittingSkip] = useState(false);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push('/login');
    }
  }, [user, authLoading, router]);

  const [loadErrors, setLoadErrors] = useState<string[]>([]);

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [subRes, plansRes, mealsRes, reqRes] = await Promise.allSettled([
        customerApi.getSubscriptions(),
        customerApi.getPlans(),
        customerApi.getMyMeals(),
        customerApi.getRequests(),
      ]);

      const failed: string[] = [];
      if (subRes.status === 'fulfilled') {
        setSubscriptions(subRes.value.data.subscriptions || []);
      } else {
        failed.push('Subscriptions');
      }

      if (plansRes.status === 'fulfilled') {
        setAvailablePlans(plansRes.value.data.plans || []);
      } else {
        failed.push('Available Packages');
      }

      if (mealsRes.status === 'fulfilled') {
        setMeals(mealsRes.value.data.meals || []);
      } else {
        failed.push('Meal Schedule');
      }

      if (reqRes.status === 'fulfilled') {
        setRequests(reqRes.value.data.requests || []);
      } else {
        failed.push('Service Requests');
      }

      setLoadErrors(failed);
    } catch (err) {
      console.error('Failed to load customer dashboard data:', err);
      setLoadErrors(['All Dashboard Records']);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (user && user.role === 'customer' && user.instructions_accepted) {
      loadData();
    }
  }, [user?.id, user?.role, user?.instructions_accepted]);



  const formatShiftName = (shifts?: string) => {
    if (!shifts) return 'Standard Meals';
    const clean = shifts.toLowerCase().trim();
    if (clean === 'breakfast,lunch,dinner' || clean === 'breakfast,dinner,lunch') return 'Breakfast + Lunch + Dinner';
    if (clean === 'breakfast,lunch' || clean === 'lunch,breakfast') return 'Breakfast + Lunch';
    if (clean === 'lunch,dinner' || clean === 'dinner,lunch') return 'Lunch + Dinner';
    if (clean === 'breakfast,dinner' || clean === 'dinner,breakfast') return 'Breakfast + Dinner';
    if (clean === 'lunch') return 'Lunch Only';
    if (clean === 'breakfast') return 'Breakfast Only';
    if (clean === 'dinner') return 'Dinner Only';
    return shifts
      .split(',')
      .map((s) => s.trim().charAt(0).toUpperCase() + s.trim().slice(1))
      .join(' + ');
  };

  const getPlanMealType = (planName: string) => {
    const lower = planName.toLowerCase();
    if (lower.includes('breakfast or dinner + lunch')) return 'OR_LUNCH';
    if (lower.includes('breakfast or dinner')) return 'OR_SIMPLE';
    return 'FIXED';
  };

  const purchaseMealTypes = (() => {
    if (!selectedPlanToBuy) return [] as string[];
    const shifts = chosenMealOption || selectedPlanToBuy.shifts || '';
    return shifts
      .split(',')
      .map((shift) => shift.trim().toLowerCase())
      .filter((shift, index, all) =>
        ['breakfast', 'lunch', 'dinner'].includes(shift) && all.indexOf(shift) === index
      );
  })();

  const checkMealIsOnTime = (dateStr: string, slot: string) => {
    try {
      const now = new Date();
      const utc = now.getTime() + now.getTimezoneOffset() * 60000;
      const istNow = new Date(utc + 3600000 * 5.5);

      const parts = dateStr.split('-').map(Number);
      if (parts.length !== 3) return false;
      const [y, m, d] = parts;

      let cutoff: Date;
      if (slot.toLowerCase() === 'dinner') {
        // Cutoff: 12:00 PM on meal date in IST
        cutoff = new Date(y, m - 1, d, 12, 0, 0, 0);
      } else {
        // Breakfast/Lunch cutoff: 00:00 start of meal date in IST (prior night)
        cutoff = new Date(y, m - 1, d, 0, 0, 0, 0);
      }

      return istNow.getTime() < cutoff.getTime();
    } catch {
      return false;
    }
  };

  const handleBuyPlan = async () => {
    if (!selectedPlanToBuy) return;
    const planType = getPlanMealType(selectedPlanToBuy.name);
    if ((planType === 'OR_LUNCH' || planType === 'OR_SIMPLE') && !chosenMealOption) {
      alert('Please select your preferred meal combination before proceeding to payment.');
      return;
    }
    const selectedShifts = chosenMealOption || selectedPlanToBuy.shifts || '';
    const mealTypes = selectedShifts
      .split(',')
      .map((shift) => shift.trim().toLowerCase())
      .filter((shift, index, all) =>
        ['breakfast', 'lunch', 'dinner'].includes(shift) && all.indexOf(shift) === index
      );
    const missingDate = mealTypes.find((shift) => !mealStartDates[shift]);
    if (missingDate) {
      alert(`Please choose the ${missingDate} start date before proceeding to payment.`);
      return;
    }
    const invalidDate = mealTypes.find((shift) => {
      const selectedDate = mealStartDates[shift];
      return selectedDate < purchaseMinStartDate || selectedDate > purchaseMaxStartDate;
    });
    if (invalidDate) {
      alert(`The ${invalidDate} start date must be between tomorrow and 7 days from today.`);
      return;
    }

    setBuying(true);
    try {
      const res = await customerApi.buyPlan(
        selectedPlanToBuy.id,
        chosenMealOption || undefined,
        purchaseQuantity,
        Object.fromEntries(mealTypes.map((shift) => [shift, mealStartDates[shift]]))
      );
      setPurchaseSuccessData(res.data);
      await loadData(true);
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to initiate plan purchase.');
    } finally {
      setBuying(false);
    }
  };

  const handleCopyUpiId = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(PAYMENT_CONFIG.upiId);
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 2500);
    }
  };

  const clearPendingUpiReturn = () => {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(UPI_RETURN_STORAGE_KEY);
    }
    upiHandoffStartedAtRef.current = null;
    setPendingUpiReturn(null);
    setShowUpiReturnReminder(false);
  };

  const handleUpiHandoff = (subscriptionId: number) => {
    if (!user || typeof window === 'undefined') return;
    const pending: PendingUpiReturn = {
      subscriptionId,
      startedAt: Date.now(),
      userId: String(user.id),
    };
    window.localStorage.setItem(UPI_RETURN_STORAGE_KEY, JSON.stringify(pending));
    upiHandoffStartedAtRef.current = pending.startedAt;
    setPendingUpiReturn(pending);
    setShowUpiReturnReminder(false);
  };

  useEffect(() => {
    if (!user || typeof window === 'undefined') return;

    const readPendingHandoff = () => {
      const raw = window.localStorage.getItem(UPI_RETURN_STORAGE_KEY);
      if (!raw) return null;
      try {
        const pending = JSON.parse(raw) as PendingUpiReturn;
        const isValid =
          pending.subscriptionId > 0 &&
          pending.userId === String(user.id) &&
          Date.now() - pending.startedAt < UPI_RETURN_EXPIRY_MS;
        if (!isValid) {
          window.localStorage.removeItem(UPI_RETURN_STORAGE_KEY);
          return null;
        }
        return pending;
      } catch {
        window.localStorage.removeItem(UPI_RETURN_STORAGE_KEY);
        return null;
      }
    };

    const offerCompletion = () => {
      if (document.visibilityState !== 'visible') return;
      const pending = readPendingHandoff();
      if (!pending || Date.now() - pending.startedAt < 1500) return;
      setPendingUpiReturn(pending);
      setShowUpiReturnReminder(true);
    };

    const existing = readPendingHandoff();
    if (existing) {
      const timer = window.setTimeout(offerCompletion, 500);
      document.addEventListener('visibilitychange', offerCompletion);
      window.addEventListener('focus', offerCompletion);
      return () => {
        window.clearTimeout(timer);
        document.removeEventListener('visibilitychange', offerCompletion);
        window.removeEventListener('focus', offerCompletion);
      };
    }

    document.addEventListener('visibilitychange', offerCompletion);
    window.addEventListener('focus', offerCompletion);
    return () => {
      document.removeEventListener('visibilitychange', offerCompletion);
      window.removeEventListener('focus', offerCompletion);
    };
  }, [user]);

  const handleReportPaymentCompleted = async (subId: number) => {
    setConfirmingPayment(true);
    try {
      await customerApi.reportPaymentCompleted(subId);
      if (pendingUpiReturn?.subscriptionId === subId) {
        clearPendingUpiReturn();
      }
      setNotification('Payment recorded. The admin will review and approve your request within a few hours.');
      setConfirmedPaymentSubIds((prev) => prev.includes(subId) ? prev : [...prev, subId]);
      await loadData(true);
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to record payment.');
    } finally {
      setConfirmingPayment(false);
    }
  };

  const handleClosePaymentModal = () => {
    setSelectedPlanToBuy(null);
    setPurchaseSuccessData(null);
    setActivePaymentModalSub(null);
    setDynamicQrUrl('');
    setPurchaseQuantityInput('1');
    setMealStartDates({});
  };

  const activePaymentDetails = useMemo(() => {
    if (purchaseSuccessData) {
      return {
        id: purchaseSuccessData.subscription_id,
        amount: purchaseSuccessData.amount,
        upiUrl: purchaseSuccessData.upi_url || `upi://pay?pa=${PAYMENT_CONFIG.upiId}&pn=${encodeURIComponent(PAYMENT_CONFIG.accountHolder)}&am=${purchaseSuccessData.amount.toFixed(2)}&cu=INR&tn=NutriSunSub${purchaseSuccessData.subscription_id}`,
      };
    }
    if (activePaymentModalSub) {
      const amount = activePaymentModalSub.plan_snapshot_price || activePaymentModalSub.plan?.price || 0;
      return {
        id: activePaymentModalSub.id,
        amount,
        upiUrl: `upi://pay?pa=${PAYMENT_CONFIG.upiId}&pn=${encodeURIComponent(PAYMENT_CONFIG.accountHolder)}&am=${amount.toFixed(2)}&cu=INR&tn=NutriSunSub${activePaymentModalSub.id}`,
      };
    }
    return null;
  }, [purchaseSuccessData, activePaymentModalSub]);

  useEffect(() => {
    let cancelled = false;
    if (!activePaymentDetails) {
      setDynamicQrUrl('');
      return;
    }
    QRCode.toDataURL(activePaymentDetails.upiUrl, { width: 720, margin: 2, errorCorrectionLevel: 'M' })
      .then((url) => { if (!cancelled) setDynamicQrUrl(url); })
      .catch(() => { if (!cancelled) setDynamicQrUrl(''); });
    return () => { cancelled = true; };
  }, [activePaymentDetails]);

  const handleAddMeals = async (event: React.FormEvent) => {
    event.preventDefault();
    if (addingMeals) return;
    setAdditionError('');
    const quantity = Number(additionQuantity);
    if (!additionDate || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 2147483647) {
      setAdditionError('Choose a date and enter a valid whole-number quantity.');
      return;
    }
    setAddingMeals(true);
    try {
      const { data } = await customerApi.addMeals({ date: additionDate, meal_slot: additionSlot, quantity });
      const sourceDates = Object.entries(data.moved_from).sort(([a], [b]) => b.localeCompare(a))
        .map(([date, count]) => `${count} from ${formatDateDDMMYYYY(date)}`).join(', ');
      setNotification(`${data.quantity} meal(s) moved to ${formatDateDDMMYYYY(additionDate)} (${sourceDates}).`);
      setScheduleMonth(Number(additionDate.slice(5, 7)));
      setScheduleYear(Number(additionDate.slice(0, 4)));
      setAdditionQuantity('1');
      await loadData(true);
    } catch (error) {
      const response = error as { response?: { data?: { error?: string } } };
      setAdditionError(response.response?.data?.error || 'Could not confirm the change. Refresh your meal schedule before trying again.');
    } finally {
      setAddingMeals(false);
    }
  };

  const handleConfirmSkip = async () => {
    if (mealsToSkip.length === 0) return;
    const quantity = Math.min(Math.max(skipQuantity, 1), mealsToSkip.length);
    let completed = 0;
    setSubmittingSkip(true);
    try {
      for (const meal of mealsToSkip.slice(0, quantity)) {
        await customerApi.requestSkip(meal.id);
        completed += 1;
      }
      setNotification(`${completed} ${completed === 1 ? 'meal' : 'meals'} cancelled successfully.`);
      setShowCancelMealsModal(false);
      setMealsToSkip([]);
      setSkipQuantity(1);
      await loadData(true);
    } catch (err: any) {
      const detail = err.response?.data?.error || 'Failed to complete the cancellation.';
      alert(completed > 0 ? `${completed} meal(s) were cancelled before an error occurred. ${detail}` : detail);
      if (completed > 0) {
        setShowCancelMealsModal(false);
        setMealsToSkip([]);
        setSkipQuantity(1);
        await loadData(true);
      }
    } finally {
      setSubmittingSkip(false);
    }
  };

  const subscriptionMealSummaries = useMemo(() => {
    const summaries = new Map<number, { delivered: number; scheduled: number; total: number }>();

    subscriptions.forEach((subscription) => {
      summaries.set(subscription.id, { delivered: 0, scheduled: 0, total: 0 });
    });

    meals.forEach((meal) => {
      if (meal.status !== 'TAKE') return;
      const summary = summaries.get(meal.subscription_id) || { delivered: 0, scheduled: 0, total: 0 };
      if (isMealCompleted(meal)) {
        summary.delivered += 1;
      } else {
        summary.scheduled += 1;
      }
      summary.total = summary.delivered + summary.scheduled;
      summaries.set(meal.subscription_id, summary);
    });

    return summaries;
  }, [meals, subscriptions]);

  const subscriptionMealLastDates = useMemo(() => {
    type MealSlot = 'breakfast' | 'lunch' | 'dinner';
    type LastDates = Partial<Record<MealSlot, string>>;
    const lastDates = new Map<number, LastDates>();

    meals.forEach((meal) => {
      if (meal.status !== 'TAKE') return;
      const slot = meal.meal_slot.toLowerCase() as MealSlot;
      if (!['breakfast', 'lunch', 'dinner'].includes(slot)) return;

      const subscriptionDates = lastDates.get(meal.subscription_id) || {};
      if (!subscriptionDates[slot] || meal.date > subscriptionDates[slot]!) {
        subscriptionDates[slot] = meal.date;
      }
      lastDates.set(meal.subscription_id, subscriptionDates);
    });

    return lastDates;
  }, [meals]);

  const formatMealDate = (date?: string) => formatDateDDMMYYYY(date, 'Not scheduled');

  const customerMealTotals = useMemo(() => {
    let delivered = 0;
    let scheduled = 0;
    subscriptionMealSummaries.forEach((summary) => {
      delivered += summary.delivered;
      scheduled += summary.scheduled;
    });
    return { delivered, scheduled, total: delivered + scheduled };
  }, [subscriptionMealSummaries]);

  const scheduleYearOptions = useMemo(() => {
    const currentYear = Number(currentISTDate.slice(0, 4));
    return Array.from({ length: currentYear - 2024 + 1 }, (_, index) => currentYear - index);
  }, [currentISTDate]);

  const monthlyMealLedger = useMemo(() => {
    type MealSlot = 'breakfast' | 'lunch' | 'dinner';
    type SlotCounts = Record<MealSlot, number>;
    type ScheduledMeals = Record<MealSlot, DailyMealLog[]>;

    const slots: MealSlot[] = ['breakfast', 'lunch', 'dinner'];
    const createCounts = (): SlotCounts => ({ breakfast: 0, lunch: 0, dinner: 0 });
    const createScheduledMeals = (): ScheduledMeals => ({ breakfast: [], lunch: [], dinner: [] });
    const deliveredTotals = createCounts();
    const scheduledTotals = createCounts();
    const daysInMonth = new Date(Date.UTC(scheduleYear, scheduleMonth, 0)).getUTCDate();
    const monthPrefix = `${scheduleYear}-${String(scheduleMonth).padStart(2, '0')}`;

    const rows = Array.from({ length: daysInMonth }, (_, index) => {
      const dayNumber = index + 1;
      const date = `${monthPrefix}-${String(dayNumber).padStart(2, '0')}`;
      const dateValue = new Date(Date.UTC(scheduleYear, scheduleMonth - 1, dayNumber));
      return {
        date,
        dateLabel: formatDateDDMMYYYY(date),
        dayLabel: dateValue.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' }),
        delivered: createCounts(),
        scheduled: createCounts(),
        scheduledMeals: createScheduledMeals(),
      };
    });

    const rowByDate = new Map(rows.map((row) => [row.date, row]));
    meals.forEach((meal) => {
      if (meal.status !== 'TAKE' || !meal.date.startsWith(monthPrefix)) return;
      const slot = meal.meal_slot.toLowerCase() as MealSlot;
      if (!slots.includes(slot)) return;
      const row = rowByDate.get(meal.date);
      if (!row) return;

      if (isMealCompleted(meal)) {
        row.delivered[slot] += 1;
        deliveredTotals[slot] += 1;
      } else {
        row.scheduled[slot] += 1;
        row.scheduledMeals[slot].push(meal);
        scheduledTotals[slot] += 1;
      }
    });

    return { rows, deliveredTotals, scheduledTotals, slots };
  }, [meals, scheduleMonth, scheduleYear]);

  const cancellableMealsInSelectedMonth = useMemo(() => {
    const monthPrefix = `${scheduleYear}-${String(scheduleMonth).padStart(2, '0')}`;
    return meals
      .filter((meal) =>
        meal.status === 'TAKE' &&
        meal.date.startsWith(monthPrefix) &&
        !isMealCompleted(meal)
      )
      .sort((a, b) => a.date.localeCompare(b.date) || a.meal_slot.localeCompare(b.meal_slot) || a.id - b.id);
  }, [meals, scheduleMonth, scheduleYear]);

  const cancellableDates = useMemo(
    () => Array.from(new Set(cancellableMealsInSelectedMonth.map((meal) => meal.date))),
    [cancellableMealsInSelectedMonth]
  );

  const selectCancellationMeals = (
    date: string,
    slot: 'breakfast' | 'lunch' | 'dinner'
  ) => {
    setCancellationDate(date);
    setCancellationMealSlot(slot);
    setMealsToSkip(
      cancellableMealsInSelectedMonth.filter(
        (meal) => meal.date === date && meal.meal_slot.toLowerCase() === slot
      )
    );
    setSkipQuantity(1);
  };

  const openCancellationModal = () => {
    const firstMeal = cancellableMealsInSelectedMonth[0];
    if (!firstMeal) {
      setNotification('There are no scheduled meals available to cancel in the selected month.');
      return;
    }
    selectCancellationMeals(
      firstMeal.date,
      firstMeal.meal_slot.toLowerCase() as 'breakfast' | 'lunch' | 'dinner'
    );
    setShowCancelMealsModal(true);
  };

  const getSlotIcon = (slot: string) => {
    switch (slot.toLowerCase()) {
      case 'breakfast':
        return <Coffee className="w-4 h-4 text-amber-500" />;
      case 'lunch':
        return <Utensils className="w-4 h-4 text-emerald-600" />;
      case 'dinner':
        return <Moon className="w-4 h-4 text-indigo-500" />;
      default:
        return <Utensils className="w-4 h-4 text-slate-500" />;
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center">
        <RefreshCw className="w-8 h-8 text-[#B92F25] animate-spin" />
      </div>
    );
  }

  // If customer has not yet accepted instructions, show mandatory onboarding modal before opening dashboard
  if (user && user.role === 'customer' && !user.instructions_accepted) {
    return (
      <div className="min-h-[80vh] flex items-center justify-center p-4">
        <CustomerInstructionsModal
          isOpen={true}
          onAccepted={() => {
            loadData(false);
          }}
        />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center">
        <RefreshCw className="w-8 h-8 text-[#B92F25] animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-8 space-y-4 sm:space-y-6 w-full max-w-full">
      {/* Welcome Banner */}
      <div className="glass-card rounded-3xl p-5 sm:p-8 border border-[#B0BE8C]/35 shadow-lg relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-3 py-1 rounded-full bg-[#B0BE8C]/25 text-[#22222B] border border-[#B0BE8C]/40 font-medium text-[11px] tracking-wider">
                Customer Portal
              </span>
              <span className="text-xs text-slate-500">Subscription Meal Service</span>
            </div>
            <h1 className="text-xl sm:text-3xl font-semibold text-[#22222B] mt-2 break-words">
              Welcome back, {user?.name}!
            </h1>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600 mt-1.5">
              <MapPin className="w-3.5 h-3.5 text-[#B92F25] shrink-0" />
              <span className="break-words">
                Delivery Address: <strong className="text-[#22222B]">{user?.delivery_address || 'None on file'}</strong>
              </span>
              <span className="text-[10px] text-slate-400 italic">(Changes handled by Admin only)</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full md:w-auto">
            <div className="p-3 rounded-2xl bg-white/90 border border-[#B0BE8C]/35 shadow-xs text-center flex-1 sm:min-w-[110px]">
              <span className="text-[10px] font-semibold text-slate-400">Scheduled Meals</span>
              <div className="text-xl sm:text-2xl font-semibold text-[#741B22]">{customerMealTotals.scheduled}</div>
            </div>
            <button
              onClick={() => setActiveTab('plans')}
              className="min-h-[44px] px-5 py-3 rounded-2xl bg-[#B92F25] hover:bg-[#741B22] text-white font-semibold text-xs shadow-md shadow-[#B92F25]/20 transition-all active:scale-95 flex items-center justify-center gap-2 w-full sm:w-auto"
            >
              <CreditCard className="w-4 h-4 shrink-0" />
              Buy / Add Plan
            </button>
          </div>
        </div>
      </div>

      {notification && (
        <div className="p-3.5 sm:p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium break-words min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{notification}</span>
          </div>
          <button
            onClick={() => setNotification(null)}
            className="min-h-[44px] px-2 py-1 text-emerald-700 hover:underline text-[11px] font-medium self-end sm:self-auto flex items-center"
          >
            Dismiss
          </button>
        </div>
      )}

      {loadErrors.length > 0 && (
        <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2 font-medium break-words min-w-0">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
            <span>
              Could not sync latest {loadErrors.join(', ')} due to a network delay. Data shown below may be partial.
            </span>
          </div>
          <button
            type="button"
            onClick={() => loadData()}
            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs shrink-0 flex items-center gap-1.5 transition-all self-end sm:self-auto"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry Sync
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar pb-1 border-b border-[#B0BE8C]/30 -mx-3 px-3 sm:mx-0 sm:px-0">
        {[
          { id: 'overview', label: 'My Subscriptions' },
          { id: 'schedule', label: 'Meal Reschedule' },
          { id: 'plans', label: 'Available Plans (Buy)' },
          { id: 'requests', label: `Meal Cancellation History (${requests.length})` },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setActiveTab(t.id as any)}
            className={`min-h-[44px] px-3.5 sm:px-4 py-2.5 rounded-2xl text-xs font-semibold whitespace-nowrap transition-all shrink-0 flex items-center justify-center ${
              activeTab === t.id
                ? 'bg-[#B0BE8C] text-[#22222B] shadow-xs border border-[#B0BE8C]'
                : 'text-[#22222B]/75 hover:bg-[#B0BE8C]/20 hover:text-[#22222B]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: MY SUBSCRIPTIONS */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Active / Pending Subscriptions */}
          <div>
            <h2 className="text-base font-semibold text-[#22222B] mb-3 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#741B22] shrink-0" />
              My Plans & Subscriptions
            </h2>

            {subscriptions.length === 0 ? (
              <div className="glass-card rounded-2xl p-6 sm:p-8 text-center text-slate-500 border border-[#B0BE8C]/35">
                <p className="font-medium text-sm text-[#22222B]">No subscriptions found.</p>
                <p className="text-xs mt-1">Browse our chef-crafted meal packages and subscribe today!</p>
                <button
                  onClick={() => setActiveTab('plans')}
                  className="mt-4 min-h-[44px] px-5 py-2.5 bg-[#B92F25] hover:bg-[#741B22] text-white rounded-xl text-xs font-medium transition-colors inline-flex items-center justify-center"
                >
                  Explore Plans
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {subscriptions.map((sub) => {
                  const isPending = sub.payment_status === 'PENDING';
                  const isActive = sub.status === 'ACTIVE';
                  const mealSummary = subscriptionMealSummaries.get(sub.id) || {
                    delivered: 0,
                    scheduled: 0,
                    total: 0,
                  };
                  const lastMealDates = subscriptionMealLastDates.get(sub.id) || {};

                  return (
                    <div
                      key={sub.id}
                      className="glass-card rounded-3xl p-4 sm:p-5 border border-[#B0BE8C]/35 shadow-sm flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                          <div className="min-w-0">
                            <span className="text-[10px] font-medium text-slate-400">Sub #{sub.id}</span>
                            <h3 className="text-base font-semibold text-[#22222B] break-words">
                              {sub.plan_snapshot_name || sub.plan?.name || 'Meal Plan'}
                            </h3>
                          </div>
                          <div>
                            {isPending && (
                              <span className="px-2.5 py-1 rounded-full bg-[#F7DE9D] text-[#22222B] border border-[#F7DE9D]/80 text-[10px] font-medium shadow-2xs whitespace-nowrap">
                                Payment Pending
                              </span>
                            )}
                            {isActive && (
                              <span className="px-2.5 py-1 rounded-full bg-[#B0BE8C]/30 text-[#22222B] text-[10px] font-medium border border-[#B0BE8C] whitespace-nowrap">
                                Active
                              </span>
                            )}
                            {sub.status === 'COMPLETED' && (
                              <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[10px] font-medium border border-slate-200 whitespace-nowrap">
                                Completed
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="mb-3 space-y-1">
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#B0BE8C]/20 border border-[#B0BE8C]/35 text-xs font-medium text-[#22222B]">
                            <span>Meals:</span>
                            <span className="text-[#741B22] font-semibold">{formatShiftName(sub.selected_shifts || sub.plan_snapshot_shifts)}</span>
                          </div>
                          <p className="text-xs text-slate-500 font-medium">
                            Duration: <strong className="text-[#22222B]">{sub.plan_snapshot_days || 7} Days</strong> • Quantity: <strong className="text-[#22222B]">{sub.quantity || 1}</strong> • Total Price: <strong className="text-[#22222B]">₹{sub.plan_snapshot_price?.toFixed(2)}</strong>
                          </p>
                        </div>

                        {/* Live meal-log summary */}
                        <div className="grid grid-cols-3 gap-1.5 sm:gap-2 p-2.5 sm:p-3 rounded-2xl bg-[#F3F5F4] border border-[#B0BE8C]/30 text-center mb-3">
                          <div>
                            <div className="text-[10px] font-medium text-slate-400">Total Meals</div>
                            <div className="text-sm font-semibold text-[#22222B]">{mealSummary.total}</div>
                          </div>
                          <div>
                            <div className="text-[10px] font-medium text-slate-400">Delivered Meals</div>
                            <div className="text-sm font-semibold text-emerald-700">{mealSummary.delivered}</div>
                          </div>
                          <div>
                            <div className="text-[10px] font-medium text-slate-400">Scheduled Meals</div>
                            <div className="text-sm font-semibold text-blue-700">{mealSummary.scheduled}</div>
                          </div>
                        </div>

                        <div className="text-[11px] text-slate-500 space-y-0.5">
                          <div>Start Date: <strong className="text-[#22222B]">{formatDateDDMMYYYY(sub.start_date, 'Pending Admin Setting')}</strong></div>
                          <div className="pt-1">
                            <div className="font-medium text-[#22222B]">Last meal dates</div>
                            {(['breakfast', 'lunch', 'dinner'] as const).map((slot) =>
                              lastMealDates[slot] ? (
                                <div key={slot} className="flex items-center justify-between gap-3">
                                  <span className="capitalize">{slot}</span>
                                  <strong className="text-[#22222B]">{formatMealDate(lastMealDates[slot])}</strong>
                                </div>
                              ) : null
                            )}
                            {!lastMealDates.breakfast && !lastMealDates.lunch && !lastMealDates.dinner && (
                              <div>Meal dates will appear after the subscription is approved and scheduled.</div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Controls */}
                      <div className="mt-4 pt-3 border-t border-[#B0BE8C]/25 flex flex-wrap items-center justify-between gap-2">
                        {isPending ? (
                          (() => {
                            const paymentReported = Boolean(sub.payment_record?.uploaded_at || confirmedPaymentSubIds.includes(sub.id));
                            return (
                              <div className="w-full space-y-2">
                                {paymentReported ? (
                                  <div className="text-[11px] text-emerald-900 bg-emerald-50 p-2.5 rounded-xl border border-emerald-200 font-medium flex items-center gap-1.5">
                                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                    <span>Payment recorded. The admin will review and approve your request within a few hours.</span>
                                  </div>
                                ) : (
                                  <div className="text-[11px] text-[#22222B] bg-[#F7DE9D]/40 p-2.5 rounded-xl border border-[#F7DE9D] font-medium flex items-center gap-1.5">
                                    <Clock className="w-4 h-4 text-[#741B22] shrink-0" />
                                    <span>Payment pending — complete it within 24 hours, then confirm below.</span>
                                  </div>
                                )}
                                <button
                                  onClick={() => {
                                    setActivePaymentModalSub(sub);
                                  }}
                                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#B92F25] hover:bg-[#741B22] text-white text-xs font-semibold transition-all flex items-center justify-center gap-1.5 shadow-xs"
                                >
                                  <CreditCard className="w-4 h-4 shrink-0" />
                                  <span>{paymentReported ? 'View Payment Details' : 'Pay Now'}</span>
                                </button>
                              </div>
                            );
                          })()
                        ) : isActive && mealSummary.scheduled > 0 ? (
                          <button
                            onClick={() => setActiveTab('schedule')}
                            className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#B0BE8C] hover:bg-[#B0BE8C] border border-[#B0BE8C] text-[#22222B] text-xs font-medium transition-all flex items-center justify-center gap-1.5"
                          >
                            <SkipForward className="w-4 h-4 text-[#741B22] shrink-0" />
                            Cancel Meals from Schedule
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>


        </div>
      )}

      {/* TAB 2: MONTHLY MEAL SCHEDULE & CANCELLATIONS */}
      {activeTab === 'schedule' && (
        <div className="space-y-4">
          <div className="glass-card rounded-3xl p-4 sm:p-5 border border-[#B0BE8C]/35 shadow-sm space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[#22222B]">Meal Schedule</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Every active meal is classified by its service time as delivered or scheduled. Cancelled source entries are excluded.
                </p>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <label className="space-y-1">
                  <span className="block text-[10px] font-semibold tracking-wider text-slate-500">Month</span>
                  <select
                    value={scheduleMonth}
                    onChange={(event) => setScheduleMonth(Number(event.target.value))}
                    className="min-h-[44px] rounded-xl border border-[#B0BE8C]/50 bg-white px-3 text-xs font-medium text-[#22222B] focus:outline-none focus:ring-2 focus:ring-[#741B22]/20"
                  >
                    {[
                      'January', 'February', 'March', 'April', 'May', 'June',
                      'July', 'August', 'September', 'October', 'November', 'December',
                    ].map((monthName, index) => (
                      <option key={monthName} value={index + 1}>{monthName}</option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="block text-[10px] font-semibold tracking-wider text-slate-500">Year</span>
                  <select
                    value={scheduleYear}
                    onChange={(event) => setScheduleYear(Number(event.target.value))}
                    className="min-h-[44px] rounded-xl border border-[#B0BE8C]/50 bg-white px-3 text-xs font-medium text-[#22222B] focus:outline-none focus:ring-2 focus:ring-[#741B22]/20"
                  >
                    {scheduleYearOptions.map((year) => (
                      <option key={year} value={year}>{year}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            <section aria-labelledby="meal-reschedule-heading" className="space-y-4 border-t border-[#B0BE8C]/35 pt-4">
              <h3 id="meal-reschedule-heading" className="text-sm font-semibold text-[#22222B]">Meal Reschedule</h3>
              <button
                type="button"
                onClick={openCancellationModal}
                disabled={cancellableMealsInSelectedMonth.length === 0}
                className="min-h-11 rounded-xl bg-[#B92F25] px-4 text-xs font-semibold text-white disabled:opacity-45"
              >
                Cancel Meals
              </button>
              <form onSubmit={handleAddMeals} className="space-y-3">
                <h4 className="text-sm font-medium text-[#22222B]">Add Meals</h4>
                <p className="text-xs text-slate-600">Move meals of the same type from your latest scheduled dates to an earlier date.</p>
                <p className="text-xs text-slate-600">Add meals before midnight at the start of the delivery day for breakfast and lunch, or before noon on the delivery day for dinner (IST).</p>
                <fieldset disabled={addingMeals} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
                  <label className="space-y-1 text-xs">
                    <span>Delivery date</span>
                    <DateInput required value={additionDate} min={new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}
                      onChange={(event) => setAdditionDate(event.target.value)}
                      className="min-h-11 w-full rounded-xl border border-[#B0BE8C]/50 bg-white px-3 text-sm" />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span>Meal type</span>
                    <select value={additionSlot} onChange={(event) => setAdditionSlot(event.target.value as MealSlot)}
                      className="block min-h-11 w-full rounded-xl border border-[#B0BE8C]/50 bg-white px-3 text-sm">
                      <option value="breakfast">Breakfast</option>
                      <option value="lunch">Lunch</option>
                      <option value="dinner">Dinner</option>
                    </select>
                  </label>
                  <label className="space-y-1 text-xs">
                    <span>Quantity</span>
                    <input type="number" min={1} step={1} required value={additionQuantity}
                      onChange={(event) => setAdditionQuantity(event.target.value)}
                      className="block min-h-11 w-full rounded-xl border border-[#B0BE8C]/50 bg-white px-3 text-sm" />
                  </label>
                  <button type="submit" className="min-h-11 rounded-xl bg-[#B0BE8C] px-4 text-xs font-semibold text-[#22222B] disabled:opacity-45">
                    {addingMeals ? 'Adding…' : 'Add Meals'}
                  </button>
                </fieldset>
                {additionError && <p role="alert" className="text-xs text-[#B92F25]">{additionError}</p>}
              </form>
            </section>
          </div>

          <div className="glass-card rounded-3xl border border-[#B0BE8C]/35 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F3F5F4] text-[#22222B]">
                    <th rowSpan={2} className="px-3 py-3 text-left font-semibold border-b border-r border-[#B0BE8C]/30">Date</th>
                    <th rowSpan={2} className="px-3 py-3 text-left font-semibold border-b border-r border-[#B0BE8C]/30">Day</th>
                    <th colSpan={3} className="px-3 py-2 text-center font-semibold text-[#22222B] border-b border-[#B0BE8C]/30">Meals</th>
                  </tr>
                  <tr className="bg-[#F3F5F4] text-[10px] tracking-wider text-slate-600">
                    {monthlyMealLedger.slots.map((slot) => (
                      <th key={`meal-${slot}`} className="px-3 py-2 text-center border-b border-r last:border-r-0 border-[#B0BE8C]/25 capitalize">
                        {slot}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#B0BE8C]/20">
                  <tr className="bg-[#F7DE9D]/25 font-semibold text-[#22222B]">
                    <td className="px-3 py-3 border-r border-[#B0BE8C]/25">Monthly Total</td>
                    <td className="px-3 py-3 border-r border-[#B0BE8C]/25">—</td>
                    {monthlyMealLedger.slots.map((slot) => (
                      <td key={`total-meal-${slot}`} className="px-3 py-3 text-center text-[#22222B] border-r last:border-r-0 border-[#B0BE8C]/25">
                        {monthlyMealLedger.deliveredTotals[slot] + monthlyMealLedger.scheduledTotals[slot]}
                      </td>
                    ))}
                  </tr>

                  {monthlyMealLedger.rows.map((row) => (
                    <tr
                      key={row.date}
                      className={`align-top transition-colors ${row.date === currentISTDate ? 'bg-[#F7DE9D]/55' : 'hover:bg-[#B0BE8C]/10'}`}
                    >
                      <td className={`px-3 py-3 font-medium text-[#22222B] whitespace-nowrap border-r border-[#B0BE8C]/20 ${row.date === currentISTDate ? 'border-l-4 border-l-[#B92F25]' : ''}`}>
                        {row.dateLabel}
                        {row.date === currentISTDate && (
                          <span className="ml-2 rounded-full bg-[#B92F25] px-2 py-0.5 text-[9px] font-semibold tracking-wide text-white">Today</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-600 font-medium border-r border-[#B0BE8C]/20">{row.dayLabel}</td>
                      {monthlyMealLedger.slots.map((slot) => (
                        <td key={`${row.date}-meal-${slot}`} className="px-2 py-2 text-center border-r last:border-r-0 border-[#B0BE8C]/20">
                          <span className="font-semibold text-[#22222B]">
                            {row.delivered[slot] + row.scheduled[slot]}
                          </span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: AVAILABLE PLANS (BUY PLAN) */}
      {activeTab === 'plans' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#22222B]">Available Subscription Packages</h2>
              <p className="text-xs text-slate-500">
                Each subscription is for one person. Sunday deliveries included.
              </p>
            </div>

            {/* Duration Filter Pills */}
            <div className="inline-flex p-1 rounded-2xl bg-[#F3F5F4] border border-[#B0BE8C]/40 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setPlanFilter('all')}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  planFilter === 'all'
                    ? 'bg-[#B0BE8C] text-[#22222B] shadow-2xs'
                    : 'text-slate-600 hover:text-[#22222B]'
                }`}
              >
                All Packages ({availablePlans.length})
              </button>
              <button
                type="button"
                onClick={() => setPlanFilter('weekly')}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  planFilter === 'weekly'
                    ? 'bg-[#B0BE8C] text-[#22222B] shadow-2xs'
                    : 'text-slate-600 hover:text-[#22222B]'
                }`}
              >
                1 Week ({availablePlans.filter((p) => p.days_count === 7).length})
              </button>
              <button
                type="button"
                onClick={() => setPlanFilter('monthly')}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  planFilter === 'monthly'
                    ? 'bg-[#B0BE8C] text-[#22222B] shadow-2xs'
                    : 'text-slate-600 hover:text-[#22222B]'
                }`}
              >
                1 Month ({availablePlans.filter((p) => p.days_count > 7).length})
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {availablePlans
              .filter((plan) => {
                if (planFilter === 'weekly') return plan.days_count === 7;
                if (planFilter === 'monthly') return plan.days_count > 7;
                return true;
              })
              .map((plan, idx) => {
                const planType = getPlanMealType(plan.name);
                const isOrPlan = planType !== 'FIXED';
                const isWeekly = plan.days_count === 7;
                const isFeatured = plan.name.toLowerCase().includes('breakfast + lunch + dinner');

                return (
                  <div
                    key={plan.id}
                    className={`glass-card rounded-3xl p-5 sm:p-6 border shadow-sm flex flex-col justify-between relative ${
                      isFeatured
                        ? 'border-[#B0BE8C] ring-2 ring-[#B0BE8C]/40 bg-white'
                        : 'border-[#B0BE8C]/35'
                    }`}
                  >
                    {isFeatured && (
                      <div className="absolute -top-3 right-5 sm:right-6">
                        <span className="px-3 py-1 rounded-full bg-[#F7DE9D] text-[#22222B] border border-[#F7DE9D]/80 text-[10px] font-semibold tracking-wider shadow-xs">
                          Complete All-Meals Plan
                        </span>
                      </div>
                    )}
                    <div>
                      <div className="flex items-center justify-between text-xs text-slate-400 font-medium mb-1">
                        <span className="px-2 py-0.5 rounded-md bg-[#F3F5F4] border border-[#B0BE8C]/30 text-[#22222B]">
                          {isWeekly ? '1 Week (7 Days)' : `1 Month (${plan.days_count} Days)`}
                        </span>
                        <span className="font-medium text-slate-600">{plan.meal_credits} Servings</span>
                      </div>

                      <h3 className="text-lg font-semibold text-[#22222B] mt-2 break-words">{plan.name}</h3>

                      <div className="text-2xl font-semibold text-[#741B22] my-3">
                        ₹{plan.price.toFixed(2)}
                      </div>

                      {/* Shift & Option Information */}
                      <div className="text-xs text-slate-600 space-y-1.5 mb-4">
                        {isOrPlan ? (
                          <div className="p-2.5 rounded-xl bg-[#F7DE9D]/30 border border-[#F7DE9D] space-y-1">
                            <span className="inline-block px-2 py-0.5 rounded-md bg-[#F7DE9D] text-[#741B22] text-[10px] font-semibold tracking-wider">
                              Meal Choice Required
                            </span>
                            <p className="text-xs text-[#22222B] font-medium">
                              {planType === 'OR_LUNCH'
                                ? 'Choose: Breakfast + Lunch OR Lunch + Dinner (2 meals/day)'
                                : 'Choose: Breakfast OR Dinner (1 meal/day)'}
                            </p>
                          </div>
                        ) : (
                          <div className="p-2.5 rounded-xl bg-[#F3F5F4] border border-[#B0BE8C]/30 text-xs">
                            <span className="text-slate-500 font-medium">Included Daily: </span>
                            <strong className="text-[#22222B]">{formatShiftName(plan.shifts)}</strong>
                          </div>
                        )}

                        <p className="text-[11px] text-slate-500">• Total Meals: <strong className="text-[#22222B]">{plan.meal_credits} meals</strong></p>
                        <p className="text-[11px] text-slate-500">• Sunday delivery & delivery charges included</p>
                      </div>
                    </div>

                    <button
                      onClick={() => {
                        setSelectedPlanToBuy(plan);
                        setPurchaseQuantityInput('1');
                        setPurchaseSuccessData(null);
                        const pType = getPlanMealType(plan.name);
                        if (pType === 'OR_LUNCH') {
                          setChosenMealOption('breakfast,lunch');
                        } else if (pType === 'OR_SIMPLE') {
                          setChosenMealOption('breakfast');
                        } else {
                          setChosenMealOption('');
                        }
                      }}
                      className="w-full min-h-[44px] py-3 px-4 rounded-xl bg-[#B92F25] hover:bg-[#741B22] text-white font-semibold text-xs shadow-md shadow-[#B92F25]/20 transition-all active:scale-95 flex items-center justify-center"
                    >
                      {isOrPlan ? 'Select Option & Buy' : 'Buy Plan'}
                    </button>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* TAB 4: SERVICE REQUESTS & HISTORY */}
      {activeTab === 'requests' && (
        <div className="space-y-4">
          <h2 className="text-base font-semibold text-[#22222B]">Meal Cancellation History</h2>

          {requests.length === 0 ? (
            <div className="glass-card rounded-2xl p-6 sm:p-8 text-center text-slate-500 border border-[#B0BE8C]/35">
              <p className="text-xs">No meal cancellations submitted yet.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {requests.map((r) => (
                <div key={r.id} className="glass-card rounded-2xl p-4 border border-[#B0BE8C]/35 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 mb-1">
                      <span className="px-2 py-0.5 rounded-md bg-[#B0BE8C]/20 border border-[#B0BE8C]/35 text-[#22222B] font-medium text-xs">
                        {r.request_type}
                      </span>
                      <span className="text-xs font-medium text-slate-600">
                        Effective: {formatDateDDMMYYYY(r.effective_date)} {r.meal_slot && `(${r.meal_slot})`}
                      </span>
                      {r.is_on_time ? (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-medium">
                          Submitted On-Time
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-[#F7DE9D]/40 border border-[#F7DE9D] text-[#22222B] text-[10px] font-medium">
                          Late Request
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Submitted at: {formatDateTimeDDMMYYYY(r.submission_time)}
                    </div>
                    {r.admin_notes && (
                      <div className="text-xs text-slate-600 mt-1 italic break-words">
                        Admin Note: &quot;{r.admin_notes}&quot;
                      </div>
                    )}
                  </div>

                  <div className="shrink-0 self-start sm:self-auto">
                    {r.status === 'PENDING' && (
                      <span className="px-3 py-1 rounded-full bg-[#F7DE9D] text-[#22222B] border border-[#F7DE9D]/80 text-xs font-medium shadow-2xs inline-block">
                        Pending Admin Approval
                      </span>
                    )}
                    {r.status === 'APPROVED' && (
                      <span className="px-3 py-1 rounded-full bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-medium inline-block">
                        Approved
                      </span>
                    )}
                    {r.status === 'REJECTED' && (
                      <span className="px-3 py-1 rounded-full bg-rose-100 border border-rose-200 text-rose-800 text-xs font-medium inline-block">
                        Rejected
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODAL: BUY PLAN & UPI QR DISPLAY */}
      {selectedPlanToBuy && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-[100] overflow-y-auto">
          <div className="bg-white rounded-3xl p-5 sm:p-8 max-w-md w-full border border-[#B0BE8C]/40 shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain my-auto">
            {!purchaseSuccessData ? (
              <>
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold text-[#22222B]">Confirm Plan Purchase</h3>
                  <button
                    onClick={() => setSelectedPlanToBuy(null)}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-slate-600 text-base"
                    aria-label="Close"
                  >
                    ✕
                  </button>
                </div>

                <div className="space-y-1">
                  <p className="text-xs text-slate-600">
                    You are subscribing to <strong className="text-[#22222B]">{selectedPlanToBuy.name}</strong> at <strong className="text-[#741B22] font-semibold">₹{selectedPlanToBuy.price.toFixed(2)}</strong> per plan.
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Duration: {selectedPlanToBuy.days_count === 7 ? '1 Week (7 Days)' : `1 Month (${selectedPlanToBuy.days_count} Days)`} • Total Servings: {selectedPlanToBuy.meal_credits * purchaseQuantity} meals
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#B0BE8C]/40 bg-[#F3F5F4] p-3.5">
                  <label className="space-y-1">
                    <span className="block text-[11px] font-semibold tracking-wide text-[#22222B]">Quantity</span>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      inputMode="numeric"
                      value={purchaseQuantityInput}
                      onChange={(event) => {
                        const nextValue = event.target.value;
                        if (nextValue === '' || /^\d+$/.test(nextValue)) {
                          setPurchaseQuantityInput(nextValue);
                        }
                      }}
                      onBlur={() => setPurchaseQuantityInput(String(purchaseQuantity))}
                      className="min-h-[44px] w-full rounded-xl border border-[#B0BE8C]/50 bg-white px-3 text-sm font-semibold text-[#22222B] outline-none focus:border-[#741B22] focus:ring-2 focus:ring-[#741B22]/15"
                    />
                  </label>
                  <div className="space-y-1 text-right">
                    <span className="block text-[11px] font-semibold tracking-wide text-[#22222B]">Total Amount</span>
                    <div className="flex min-h-[44px] items-center justify-end text-xl font-semibold text-[#741B22]">
                      ₹{(selectedPlanToBuy.price * purchaseQuantity).toFixed(2)}
                    </div>
                  </div>
                </div>

                {/* Meal Combination Selection for "OR" Plans */}
                {getPlanMealType(selectedPlanToBuy.name) === 'OR_LUNCH' && (
                  <div className="space-y-2 p-3.5 bg-[#F3F5F4] rounded-2xl border border-[#B0BE8C]/40">
                    <label className="text-xs font-semibold text-[#22222B] block">
                      Choose Your Daily Meal Combination (2 meals/day) <span className="text-[#B92F25]">*</span>
                    </label>
                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setChosenMealOption('breakfast,lunch');
                        }}
                        className={`p-3 rounded-xl border text-left text-xs transition-all flex items-center justify-between ${
                          chosenMealOption === 'breakfast,lunch'
                            ? 'border-[#741B22] bg-white ring-2 ring-[#741B22]/20 font-semibold text-[#22222B] shadow-xs'
                            : 'border-[#B0BE8C]/40 bg-white hover:bg-[#F3F5F4] text-slate-700'
                        }`}
                      >
                        <div>
                          <div className="font-medium text-[#22222B]">Option A: Breakfast + Lunch</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">Morning & Afternoon deliveries</div>
                        </div>
                        <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${chosenMealOption === 'breakfast,lunch' ? 'border-[#741B22] bg-[#741B22]' : 'border-slate-300'}`}>
                          {chosenMealOption === 'breakfast,lunch' && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setChosenMealOption('lunch,dinner');
                        }}
                        className={`p-3 rounded-xl border text-left text-xs transition-all flex items-center justify-between ${
                          chosenMealOption === 'lunch,dinner'
                            ? 'border-[#741B22] bg-white ring-2 ring-[#741B22]/20 font-semibold text-[#22222B] shadow-xs'
                            : 'border-[#B0BE8C]/40 bg-white hover:bg-[#F3F5F4] text-slate-700'
                        }`}
                      >
                        <div>
                          <div className="font-medium text-[#22222B]">Option B: Lunch + Dinner</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">Afternoon & Evening deliveries</div>
                        </div>
                        <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${chosenMealOption === 'lunch,dinner' ? 'border-[#741B22] bg-[#741B22]' : 'border-slate-300'}`}>
                          {chosenMealOption === 'lunch,dinner' && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </div>
                      </button>
                    </div>
                  </div>
                )}

                {getPlanMealType(selectedPlanToBuy.name) === 'OR_SIMPLE' && (
                  <div className="space-y-2 p-3.5 bg-[#F3F5F4] rounded-2xl border border-[#B0BE8C]/40">
                    <label className="text-xs font-semibold text-[#22222B] block">
                      Choose Your Daily Meal Slot (1 meal/day) <span className="text-[#B92F25]">*</span>
                    </label>
                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setChosenMealOption('breakfast');
                        }}
                        className={`p-3 rounded-xl border text-left text-xs transition-all flex items-center justify-between ${
                          chosenMealOption === 'breakfast'
                            ? 'border-[#741B22] bg-white ring-2 ring-[#741B22]/20 font-semibold text-[#22222B] shadow-xs'
                            : 'border-[#B0BE8C]/40 bg-white hover:bg-[#F3F5F4] text-slate-700'
                        }`}
                      >
                        <div>
                          <div className="font-medium text-[#22222B]">Option A: Breakfast Only</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">Morning delivery every scheduled day</div>
                        </div>
                        <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${chosenMealOption === 'breakfast' ? 'border-[#741B22] bg-[#741B22]' : 'border-slate-300'}`}>
                          {chosenMealOption === 'breakfast' && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setChosenMealOption('dinner');
                        }}
                        className={`p-3 rounded-xl border text-left text-xs transition-all flex items-center justify-between ${
                          chosenMealOption === 'dinner'
                            ? 'border-[#741B22] bg-white ring-2 ring-[#741B22]/20 font-semibold text-[#22222B] shadow-xs'
                            : 'border-[#B0BE8C]/40 bg-white hover:bg-[#F3F5F4] text-slate-700'
                        }`}
                      >
                        <div>
                          <div className="font-medium text-[#22222B]">Option B: Dinner Only</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">Evening delivery every scheduled day</div>
                        </div>
                        <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${chosenMealOption === 'dinner' ? 'border-[#741B22] bg-[#741B22]' : 'border-slate-300'}`}>
                          {chosenMealOption === 'dinner' && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </div>
                      </button>
                    </div>
                  </div>
                )}

                {getPlanMealType(selectedPlanToBuy.name) === 'FIXED' && (
                  <div className="p-3 bg-[#F3F5F4] rounded-2xl border border-[#B0BE8C]/35 text-xs">
                    <span className="text-slate-500 font-medium">Included Daily Deliveries: </span>
                    <strong className="text-[#22222B]">{formatShiftName(selectedPlanToBuy.shifts)}</strong>
                  </div>
                )}

                {purchaseMealTypes.length > 0 && (
                  <div className="space-y-2 rounded-2xl border border-[#B0BE8C]/40 bg-[#F3F5F4] p-3.5">
                    <div>
                      <p className="text-xs font-semibold text-[#22222B]">Choose delivery start dates</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">Select a start date separately for each meal type, from tomorrow through 7 days from today.</p>
                    </div>
                    <div className={`grid gap-2 ${purchaseMealTypes.length > 1 ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
                      {purchaseMealTypes.map((mealType) => (
                        <label key={mealType} className="space-y-1">
                          <span className="block text-[11px] font-medium capitalize text-[#22222B]">{mealType}</span>
                          <DateInput
                            
                            min={purchaseMinStartDate}
                            max={purchaseMaxStartDate}
                            required
                            value={mealStartDates[mealType] || ''}
                            onChange={(event) =>
                              setMealStartDates((current) => ({ ...current, [mealType]: event.target.value }))
                            }
                            className="min-h-[44px] w-full rounded-xl border border-[#B0BE8C]/50 bg-white px-3 text-xs text-[#22222B] outline-none focus:border-[#741B22] focus:ring-2 focus:ring-[#741B22]/15"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex gap-2">
                  <button
                    onClick={handleClosePaymentModal}
                    className="flex-1 min-h-[44px] py-2.5 px-3 rounded-xl bg-[#B0BE8C] hover:bg-[#B0BE8C] border border-[#B0BE8C] text-[#22222B] text-xs font-medium transition-colors flex items-center justify-center"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleBuyPlan}
                    disabled={buying}
                    className="flex-1 min-h-[44px] py-2.5 px-3 rounded-xl bg-[#B92F25] text-white text-xs font-semibold shadow-md hover:bg-[#741B22] disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
                  >
                    {buying ? 'Opening Secure Payment...' : 'Proceed to Secure Payment'}
                  </button>
                </div>
              </>
            ) : (
              (() => {
                const subId = purchaseSuccessData.subscription_id;
                const paymentReported = Boolean(purchaseSuccessData.payment_reported || confirmedPaymentSubIds.includes(subId));

                return (
                  <div className="space-y-4">
                    {/* Header */}
                    <div className="text-center space-y-1">
                      <div className="w-10 h-10 rounded-full bg-[#B0BE8C]/30 text-[#22222B] border border-[#B0BE8C] flex items-center justify-center mx-auto">
                        <CreditCard className="w-5 h-5 text-[#741B22]" />
                      </div>
                      <h3 className="text-lg font-semibold text-[#22222B]">Manual UPI Payment</h3>
                      <p className="text-xs text-slate-500">
                        Order #{subId} • Plan: <strong className="text-[#22222B]">{purchaseSuccessData.plan_name}</strong> × {purchaseSuccessData.quantity}
                      </p>
                      <div className="inline-block px-3 py-0.5 rounded-full bg-[#B0BE8C]/20 border border-[#B0BE8C]/40 text-xs font-semibold text-[#741B22]">
                        {formatShiftName(chosenMealOption || selectedPlanToBuy?.shifts)}
                      </div>
                    </div>

                    {/* Payable Amount & Payee Info */}
                    <div className="p-3.5 rounded-2xl bg-[#F3F5F4] border border-[#B0BE8C]/40 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between border-b border-[#B0BE8C]/25 pb-2">
                        <span className="font-medium text-slate-500">Exact Payable Amount:</span>
                        <span className="text-lg font-semibold text-[#741B22]">₹{purchaseSuccessData.amount.toFixed(2)}</span>
                      </div>
                      <div className="space-y-1 text-slate-600">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">UPI Name:</span>
                          <strong className="text-[#22222B]">{PAYMENT_CONFIG.accountHolder}</strong>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">UPI ID:</span>
                          <code className="text-[#22222B] font-medium bg-white px-2 py-0.5 rounded border border-[#B0BE8C]/40 text-[11px] break-all">
                            {PAYMENT_CONFIG.upiId}
                          </code>
                        </div>
                      </div>

                      {/* Mobile convenience buttons: Copy UPI ID, Pay via UPI, and Download QR */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleCopyUpiId}
                          className="min-h-[44px] py-2 px-3 rounded-xl bg-white border border-[#B0BE8C] hover:bg-[#B0BE8C]/20 text-[#22222B] text-xs font-medium transition-all flex items-center justify-center gap-1.5 shadow-2xs"
                        >
                          {copiedUpi ? <Check className="w-4 h-4 text-emerald-600 shrink-0" /> : <Copy className="w-4 h-4 text-[#741B22] shrink-0" />}
                          <span>{copiedUpi ? 'Copied!' : 'Copy UPI ID'}</span>
                        </button>

                        <a
                          href={dynamicQrUrl || purchaseSuccessData.upi_url || '#'}
                          download={`NutriSun_UPI_Order_${subId}.png`}
                          className="min-h-[44px] py-2 px-3 rounded-xl bg-white border border-[#B0BE8C] hover:bg-[#B0BE8C]/20 text-[#22222B] text-xs font-medium transition-all flex items-center justify-center gap-1.5 shadow-2xs text-center"
                        >
                          <Download className="w-4 h-4 text-[#741B22] shrink-0" />
                          <span>Download QR</span>
                        </a>
                      </div>
                    </div>

                    {/* Karur Vysya Bank UPI QR Image (Displayed clearly without cropping, stretching, overlays, or changes) */}
                    <div className="p-3 sm:p-4 rounded-2xl bg-white border border-[#B0BE8C]/40 flex flex-col items-center justify-center shadow-xs">
                      <img
                        src={dynamicQrUrl || PAYMENT_CONFIG.qrAssetPath}
                        alt={`NutriSun UPI QR code for order ${subId} and amount ₹${purchaseSuccessData.amount.toFixed(2)}`}
                        className="w-full max-w-[260px] sm:max-w-[280px] h-auto object-contain rounded-xl"
                      />
                    </div>

                    {/* Instruction Box */}
                    <div className="p-3.5 rounded-2xl bg-[#F7DE9D]/30 border border-[#F7DE9D] text-[#22222B] text-xs font-medium space-y-1">
                      <div className="font-medium flex items-center gap-1.5 text-[#741B22]">
                        <Info className="w-4 h-4 shrink-0" />
                        <span>Instructions:</span>
                      </div>
                      <p className="leading-relaxed text-slate-800">{PAYMENT_CONFIG.instruction}</p>
                    </div>

                    {/* Customer payment confirmation */}
                    {paymentReported ? (
                      <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs space-y-1.5">
                        <div className="font-semibold text-emerald-800 flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Payment recorded.</span>
                        </div>
                        <p className="text-emerald-900 leading-relaxed text-[11px]">
                          The admin will review and approve your request within a few hours.
                        </p>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleReportPaymentCompleted(subId)}
                        disabled={confirmingPayment}
                        className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#B92F25] hover:bg-[#741B22] disabled:opacity-50 text-white font-semibold text-xs shadow-md transition-all flex items-center justify-center gap-1.5"
                      >
                        {confirmingPayment ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                            <span>Recording Payment...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>I Have Completed Payment</span>
                          </>
                        )}
                      </button>
                    )}

                  </div>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* MODAL: VIEW PAYMENT QR / SUBMIT PROOF FOR EXISTING PENDING SUBSCRIPTION */}
      {activePaymentModalSub && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-[100] overflow-y-auto">
          <div className="bg-white rounded-3xl p-5 sm:p-7 max-w-md w-full border border-[#B0BE8C]/40 shadow-2xl space-y-4 max-h-[92dvh] overflow-y-auto overscroll-contain my-auto">
            {/* Header */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] font-medium text-slate-400">Order #{activePaymentModalSub.id}</span>
                <h3 className="text-lg font-semibold text-[#22222B]">Manual UPI Payment</h3>
                <p className="text-xs text-slate-500">
                  Plan: <strong className="text-[#22222B]">{activePaymentModalSub.plan_snapshot_name || activePaymentModalSub.plan?.name}</strong> × {activePaymentModalSub.quantity || 1}
                </p>
                <div className="inline-block mt-1 px-2.5 py-0.5 rounded-full bg-[#B0BE8C]/20 border border-[#B0BE8C]/40 text-xs font-semibold text-[#741B22]">
                  {formatShiftName(activePaymentModalSub.selected_shifts || activePaymentModalSub.plan_snapshot_shifts)}
                </div>
              </div>
              <button
                onClick={handleClosePaymentModal}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Payable Amount & Payee Info */}
            <div className="p-3.5 rounded-2xl bg-[#F3F5F4] border border-[#B0BE8C]/40 space-y-2.5 text-xs">
              <div className="flex items-center justify-between border-b border-[#B0BE8C]/25 pb-2">
                <span className="font-medium text-slate-500">Exact Payable Amount:</span>
                <span className="text-lg font-semibold text-[#741B22]">
                  ₹{(activePaymentModalSub.plan_snapshot_price || activePaymentModalSub.plan?.price || 0).toFixed(2)}
                </span>
              </div>
              <div className="space-y-1 text-slate-600">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">UPI Name:</span>
                  <strong className="text-[#22222B]">{PAYMENT_CONFIG.accountHolder}</strong>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">UPI ID:</span>
                  <code className="text-[#22222B] font-medium bg-white px-2 py-0.5 rounded border border-[#B0BE8C]/40 text-[11px] break-all">
                    {PAYMENT_CONFIG.upiId}
                  </code>
                </div>
              </div>

              {/* Mobile convenience buttons: Copy UPI ID, Pay via UPI, and Download QR */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCopyUpiId}
                  className="min-h-[44px] py-2 px-3 rounded-xl bg-white border border-[#B0BE8C] hover:bg-[#B0BE8C]/20 text-[#22222B] text-xs font-medium transition-all flex items-center justify-center gap-1.5 shadow-2xs"
                >
                  {copiedUpi ? <Check className="w-4 h-4 text-emerald-600 shrink-0" /> : <Copy className="w-4 h-4 text-[#741B22] shrink-0" />}
                  <span>{copiedUpi ? 'Copied!' : 'Copy UPI ID'}</span>
                </button>

                <a
                  href={dynamicQrUrl || activePaymentDetails?.upiUrl || '#'}
                  download={`NutriSun_UPI_Order_${activePaymentModalSub.id}.png`}
                  className="min-h-[44px] py-2 px-3 rounded-xl bg-white border border-[#B0BE8C] hover:bg-[#B0BE8C]/20 text-[#22222B] text-xs font-medium transition-all flex items-center justify-center gap-1.5 shadow-2xs text-center"
                >
                  <Download className="w-4 h-4 text-[#741B22] shrink-0" />
                  <span>Download QR</span>
                </a>
              </div>
            </div>

            {/* Karur Vysya Bank UPI QR Image */}
            <div className="p-3 sm:p-4 rounded-2xl bg-white border border-[#B0BE8C]/40 flex flex-col items-center justify-center shadow-xs">
              <img
                src={dynamicQrUrl || PAYMENT_CONFIG.qrAssetPath}
                alt={`NutriSun UPI QR code for order ${activePaymentModalSub.id}`}
                className="w-full max-w-[260px] sm:max-w-[280px] h-auto object-contain rounded-xl"
              />
            </div>

            {/* Instruction Box */}
            <div className="p-3.5 rounded-2xl bg-[#F7DE9D]/30 border border-[#F7DE9D] text-[#22222B] text-xs font-medium space-y-1">
              <div className="font-medium flex items-center gap-1.5 text-[#741B22]">
                <Info className="w-4 h-4 shrink-0" />
                <span>Instructions:</span>
              </div>
              <p className="leading-relaxed text-slate-800">{PAYMENT_CONFIG.instruction}</p>
            </div>

            {/* Customer payment confirmation */}
            {(Boolean(activePaymentModalSub.payment_record?.uploaded_at) || confirmedPaymentSubIds.includes(activePaymentModalSub.id)) ? (
              <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs space-y-1.5">
                <div className="font-semibold text-emerald-800 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Payment recorded.</span>
                </div>
                <p className="text-emerald-900 leading-relaxed text-[11px]">
                  The admin will review and approve your request within a few hours.
                </p>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handleReportPaymentCompleted(activePaymentModalSub.id)}
                disabled={confirmingPayment}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#B92F25] hover:bg-[#741B22] disabled:opacity-50 text-white font-semibold text-xs shadow-md transition-all flex items-center justify-center gap-1.5"
              >
                {confirmingPayment ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                    <span>Recording Payment...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>I Have Completed Payment</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleClosePaymentModal}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#B0BE8C] hover:bg-[#B0BE8C] border border-[#B0BE8C] text-[#22222B] text-xs font-medium transition-colors flex items-center justify-center"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* REMINDER: CUSTOMER RETURNED FROM A UPI APP WITHOUT SUBMITTING */}
      {showUpiReturnReminder && pendingUpiReturn && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-[110]">
          <div className="bg-white rounded-3xl p-5 sm:p-7 max-w-sm w-full border border-[#B0BE8C]/40 shadow-2xl space-y-4">
            <div className="w-11 h-11 rounded-full bg-[#F7DE9D]/45 border border-[#F7DE9D] flex items-center justify-center">
              <AlertCircle className="w-5 h-5 text-[#741B22]" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-semibold text-[#22222B]">Have you completed the payment?</h3>
              <p className="text-xs leading-relaxed text-slate-600">
                Your purchase request has not been submitted yet. Confirm the payment now so the admin can review order #{pendingUpiReturn.subscriptionId}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleReportPaymentCompleted(pendingUpiReturn.subscriptionId)}
              disabled={confirmingPayment}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#B92F25] hover:bg-[#741B22] disabled:opacity-50 text-white text-xs font-semibold shadow-md transition-colors flex items-center justify-center gap-2"
            >
              {confirmingPayment ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Submitting...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Payment completed — submit now</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                clearPendingUpiReturn();
                handleClosePaymentModal();
                setNotification('Purchase cancelled. No payment confirmation was submitted.');
              }}
              disabled={confirmingPayment}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-white hover:bg-[#F3F5F4] border border-[#B0BE8C] text-[#22222B] text-xs font-medium transition-colors"
            >
              Cancel purchase
            </button>
          </div>
        </div>
      )}

      {pendingUpiReturn && !showUpiReturnReminder && (
        <button
          type="button"
          onClick={() => setShowUpiReturnReminder(true)}
          className="fixed left-3 right-3 bottom-3 sm:left-auto sm:right-5 sm:w-[360px] z-[90] rounded-2xl border border-[#F7DE9D] bg-white px-4 py-3 text-left shadow-xl"
        >
          <span className="block text-xs font-semibold text-[#741B22]">Unfinished purchase</span>
          <span className="block mt-0.5 text-[11px] text-slate-600">Return to order #{pendingUpiReturn.subscriptionId} and complete submission.</span>
        </button>
      )}

      {/* MODAL: CANCEL SCHEDULED MEALS */}
      {showCancelMealsModal && (() => {
        const isOnTime = checkMealIsOnTime(cancellationDate, cancellationMealSlot);
        const slotCounts = (['breakfast', 'lunch', 'dinner'] as const).reduce(
          (counts, slot) => ({
            ...counts,
            [slot]: cancellableMealsInSelectedMonth.filter(
              (meal) => meal.date === cancellationDate && meal.meal_slot.toLowerCase() === slot
            ).length,
          }),
          { breakfast: 0, lunch: 0, dinner: 0 }
        );
        return (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-[100] overflow-y-auto">
            <div className="bg-white rounded-3xl p-5 sm:p-8 max-w-md w-full border border-[#B0BE8C]/40 shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain my-auto">
              <h3 className="text-lg font-semibold text-[#22222B]">Cancel Meals</h3>
              <p className="text-xs text-slate-600">
                Choose the scheduled delivery date, meal type, and number of meals to cancel.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1.5">
                  <span className="block text-xs font-semibold text-[#22222B]">Delivery date</span>
                  <select
                    value={cancellationDate}
                    onChange={(event) => {
                      const date = event.target.value;
                      const mealsOnDate = cancellableMealsInSelectedMonth.filter((meal) => meal.date === date);
                      const currentSlotAvailable = mealsOnDate.some(
                        (meal) => meal.meal_slot.toLowerCase() === cancellationMealSlot
                      );
                      const slot = currentSlotAvailable
                        ? cancellationMealSlot
                        : mealsOnDate[0].meal_slot.toLowerCase() as 'breakfast' | 'lunch' | 'dinner';
                      selectCancellationMeals(date, slot);
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-[#B0BE8C]/60 bg-white px-3 text-sm font-medium text-[#22222B] focus:outline-none focus:ring-2 focus:ring-[#741B22]/20"
                  >
                    {cancellableDates.map((date) => (
                      <option key={date} value={date}>
                        {formatDateDDMMYYYY(date)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1.5">
                  <span className="block text-xs font-semibold text-[#22222B]">Meal type</span>
                  <select
                    value={cancellationMealSlot}
                    onChange={(event) =>
                      selectCancellationMeals(
                        cancellationDate,
                        event.target.value as 'breakfast' | 'lunch' | 'dinner'
                      )
                    }
                    className="w-full min-h-[44px] rounded-xl border border-[#B0BE8C]/60 bg-white px-3 text-sm font-medium text-[#22222B] focus:outline-none focus:ring-2 focus:ring-[#741B22]/20"
                  >
                    {(['breakfast', 'lunch', 'dinner'] as const).map((slot) => (
                      <option key={slot} value={slot} disabled={slotCounts[slot] === 0}>
                        {slot.charAt(0).toUpperCase() + slot.slice(1)} ({slotCounts[slot]})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <span className="block text-xs font-semibold text-[#22222B] mb-1.5">Quantity</span>
                <input
                  type="number"
                  min={1}
                  max={mealsToSkip.length}
                  value={skipQuantity}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    setSkipQuantity(Math.min(Math.max(Number.isFinite(value) ? value : 1, 1), mealsToSkip.length));
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-[#B0BE8C]/60 bg-white px-3 text-sm font-semibold text-[#22222B] focus:outline-none focus:ring-2 focus:ring-[#741B22]/20"
                />
                <span className="block text-[10px] text-slate-500 font-medium mt-1.5">
                  Maximum available for this selection: {mealsToSkip.length}.
                </span>
              </label>

              {isOnTime ? (
                <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs font-medium space-y-1.5">
                  <div className="font-semibold text-emerald-800 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Before Cutoff (Eligible for Rescheduling)</span>
                  </div>
                  <p>• The selected meal quantity will be cancelled immediately.</p>
                  <p>• Each cancelled meal will automatically move to the next available date for the same meal type.</p>
                </div>
              ) : (
                <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 text-rose-950 text-xs font-medium space-y-1.5">
                  <div className="font-semibold text-rose-800 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>At or After Cut-off (Late Cancellation)</span>
                  </div>
                  <p className="font-medium text-rose-900">• Cut-off passed (Breakfast/Lunch: prior night, Dinner: 12:00 PM same day).</p>
                  <p>• The selected meal quantity will be cancelled immediately.</p>
                  <p className="font-medium text-rose-700">• No replacement meals will be added.</p>
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  onClick={() => {
                    setShowCancelMealsModal(false);
                    setMealsToSkip([]);
                    setSkipQuantity(1);
                  }}
                  disabled={submittingSkip}
                  className="flex-1 min-h-[44px] py-2.5 px-3 rounded-xl bg-[#B0BE8C] border border-[#B0BE8C] text-[#22222B] text-xs font-medium transition-colors flex items-center justify-center disabled:opacity-60"
                >
                  Keep Meals
                </button>
                <button
                  onClick={handleConfirmSkip}
                  disabled={submittingSkip || mealsToSkip.length === 0}
                  className={`flex-1 min-h-[44px] py-2.5 px-3 rounded-xl text-white text-xs font-semibold shadow-md transition-colors flex items-center justify-center disabled:opacity-60 ${
                    isOnTime ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-[#B92F25] hover:bg-[#741B22]'
                  }`}
                >
                  {submittingSkip
                    ? 'Processing...'
                    : isOnTime
                      ? `Cancel & Move ${skipQuantity}`
                      : `Cancel ${skipQuantity}`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}


    </div>
  );
}




