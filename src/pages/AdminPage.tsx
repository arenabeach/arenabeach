import { useState, useEffect, useCallback, useRef } from "react";
import { motion } from "framer-motion";
import { getAdminBookings, updateBookingStatus, deleteBooking, addManualBooking, Booking, courtNames, courtPrices, timeSlots, getBlockedSlots, blockSlot, unblockSlot, blockAllSlots, unblockAllSlots, formatSlotRange, getRecurringBlockedSlots, blockSlotRecurring, unblockSlotRecurring, blockAllSlotsRecurring, unblockAllSlotsRecurring, getMonthlySubscribers, addMonthlySubscriber, deleteMonthlySubscriber, addBookingForSubscriber, ensureSubscriberBookings, endSubscriberAtMonthEnd, calcTenisPrice, sportsForCourt, subscriberSessionPrice, subscriberValueForSessions, countWeekdaysInMonth } from "@/lib/bookings";
import type { Sport, MonthlySubscriber } from "@/lib/bookings";
import { loginAdmin, isSessionValid, clearSession } from "@/lib/auth";
import { getPushStatus, enablePush, disablePush, sendTestPush, type PushStatus } from "@/lib/push";
import { format, getDay, getDaysInMonth, addDays } from "date-fns";
import { ptBR } from "date-fns/locale";
import { CheckCircle, XCircle, Clock, ArrowLeft, LogOut, Lock, Trash2, Search, ChevronLeft, ChevronRight, CalendarIcon, LayoutGrid, List, Loader2, Plus, X, DollarSign, Ban, Unlock, UserPlus, Users, Repeat, Calendar as CalendarOnly, Menu, Bell, BellOff, CircleDot, Sun, Moon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar as CalendarUI } from "@/components/ui/calendar";
import { cn } from "@/lib/utils";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

const statusConfig = {
  pendente: { label: "Pendente", icon: Clock, color: "text-amber-700 bg-amber-100 dark:text-amber-400 dark:bg-amber-900/30" },
  confirmado: { label: "Confirmado", icon: CheckCircle, color: "text-emerald-700 bg-emerald-100 dark:text-emerald-400 dark:bg-emerald-900/30" },
  cancelado: { label: "Cancelado", icon: XCircle, color: "text-red-700 bg-red-100 dark:text-red-400 dark:bg-red-900/30" },
};

const courtIds = Object.keys(courtNames);

// Toca um "ding-ding" agudo via Web Audio API quando um novo agendamento é confirmado
const playNotificationSound = (() => {
  let ctx: AudioContext | null = null;
  return () => {
    try {
      if (!ctx) {
        const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ctx = new Ctor();
      }
      if (ctx.state === "suspended") ctx.resume();
      const now = ctx.currentTime;
      const tone = (freq: number, start: number, dur: number) => {
        const osc = ctx!.createOscillator();
        const gain = ctx!.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, now + start);
        gain.gain.linearRampToValueAtTime(0.3, now + start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
        osc.connect(gain);
        gain.connect(ctx!.destination);
        osc.start(now + start);
        osc.stop(now + start + dur);
      };
      tone(880, 0, 0.3);
      tone(1320, 0.18, 0.35);
    } catch (err) {
      console.warn("Não foi possível tocar som de notificação:", err);
    }
  };
})();

const AdminPage = () => {
  const [authenticated, setAuthenticated] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState("");
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<"todos" | Booking["status"]>("todos");
  const [searchTerm, setSearchTerm] = useState("");
  const [tab, setTab] = useState<"quadras" | "lista" | "caixa" | "mensalistas">("quadras");
  const [selectedDate, setSelectedDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [selectedMonth, setSelectedMonth] = useState(() => format(new Date(), "yyyy-MM"));
  const [manualBooking, setManualBooking] = useState<{ courtId: string; courtName: string; times: string[] } | null>(null);
  const [manualSlots, setManualSlots] = useState<{ courtId: string; times: string[] }>({ courtId: "", times: [] });
  const [manualName, setManualName] = useState("");
  const [manualPhone, setManualPhone] = useState("");
  const [manualSport, setManualSport] = useState<Sport | null>(null);
  const [manualPrice, setManualPrice] = useState("");
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [blockedSlots, setBlockedSlots] = useState<Record<string, Set<string>>>({});
  const [recurringBlockedSlots, setRecurringBlockedSlots] = useState<Record<string, Set<string>>>({});
  const [blockMode, setBlockMode] = useState(false);
  const [blockType, setBlockType] = useState<"date" | "recurring">("date");
  const [subscribers, setSubscribers] = useState<MonthlySubscriber[]>([]);
  const [subscribersLoading, setSubscribersLoading] = useState(false);
  const [showMonthly, setShowMonthly] = useState(false);
  const [monthlyCourtId, setMonthlyCourtId] = useState<string>("");
  const [monthlyName, setMonthlyName] = useState("");
  const [monthlyPhone, setMonthlyPhone] = useState("");
  const [monthlySport, setMonthlySport] = useState<Sport | null>(null);
  const [monthlyMonth, setMonthlyMonth] = useState(() => format(new Date(), "yyyy-MM"));
  const [monthlyWeekdays, setMonthlyWeekdays] = useState<number[]>([]);
  const [monthlyTimes, setMonthlyTimes] = useState<string[]>([]);
  const [monthlyPrice, setMonthlyPrice] = useState("");
  const [monthlySubmitting, setMonthlySubmitting] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<MonthlySubscriber | null>(null);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [confirmMonthTarget, setConfirmMonthTarget] = useState<{ sub: MonthlySubscriber; monthYM: string } | null>(null);
  const [confirmMonthLoading, setConfirmMonthLoading] = useState(false);
  const [expandedSubs, setExpandedSubs] = useState<Set<string>>(new Set());
  const knownConfirmedIdsRef = useRef<Set<string> | null>(null);
  const warnedConflictIdsRef = useRef<Set<string>>(new Set());
  const navigate = useNavigate();

  useEffect(() => {
    if (isSessionValid()) {
      setAuthenticated(true);
    }
  }, []);

  // Torna o painel instalável como app (iPhone: Compartilhar → Adicionar à Tela
  // de Início). O manifesto só existe nesta página, pra quem instalar o site
  // público continuar caindo na página inicial.
  useEffect(() => {
    const added: HTMLElement[] = [];
    const addTag = (tag: string, attrs: Record<string, string>) => {
      const el = document.createElement(tag);
      Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
      document.head.appendChild(el);
      added.push(el);
    };
    addTag("link", { rel: "manifest", href: "/admin.webmanifest" });
    addTag("meta", { name: "apple-mobile-web-app-capable", content: "yes" });
    addTag("meta", { name: "apple-mobile-web-app-title", content: "Arena Admin" });
    addTag("meta", { name: "mobile-web-app-capable", content: "yes" });
    return () => added.forEach((el) => el.remove());
  }, []);

  // ---------- Avisos (notificação no celular/computador) ----------
  const [pushStatus, setPushStatus] = useState<PushStatus>("unsupported");
  const [pushBusy, setPushBusy] = useState(false);
  useEffect(() => {
    if (authenticated) getPushStatus().then(setPushStatus);
  }, [authenticated]);

  const handlePushButton = async () => {
    if (pushStatus === "needs-install") {
      toast.info(
        "Para receber avisos no iPhone: toque em Compartilhar (quadrado com seta) → \"Adicionar à Tela de Início\". Depois abra o painel pelo ícone Arena Admin e toque em Ativar avisos.",
        { duration: 15000 }
      );
      return;
    }
    if (pushStatus === "denied") {
      toast.error(
        "As notificações estão bloqueadas neste aparelho. No iPhone: Ajustes → Notificações → Arena Admin. No computador: clique no cadeado ao lado do endereço do site → Notificações → Permitir.",
        { duration: 15000 }
      );
      return;
    }
    setPushBusy(true);
    try {
      if (pushStatus === "enabled") {
        const r = await sendTestPush();
        if (r.sent > 0) {
          toast.success(`Aviso de teste enviado para ${r.sent} aparelho(s).`);
        } else {
          toast.error("Nenhum aparelho recebeu o teste. Desative e ative os avisos de novo.");
        }
      } else {
        await enablePush();
        setPushStatus("enabled");
        const r = await sendTestPush();
        toast.success(
          r.sent > 0
            ? "Avisos ativados! Você deve receber uma notificação de teste agora."
            : "Avisos ativados neste aparelho."
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao ativar os avisos.");
      setPushStatus(await getPushStatus());
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    if (!window.confirm("Parar de receber avisos de reserva neste aparelho?")) return;
    setPushBusy(true);
    try {
      await disablePush();
      toast.success("Avisos desativados neste aparelho.");
    } catch {
      toast.error("Erro ao desativar os avisos.");
    } finally {
      setPushStatus(await getPushStatus());
      setPushBusy(false);
    }
  };

  const refreshBookings = useCallback(async () => {
    setLoading(true);
    try {
      const { bookings: data, paidConflicts } = await getAdminBookings();

      // PIX pago, mas o horário já era de outra pessoa: avisa (uma vez por sessão)
      // pra devolver o dinheiro ou remarcar com o cliente.
      paidConflicts
        .filter((c) => !warnedConflictIdsRef.current.has(c.id))
        .forEach((c) => {
          warnedConflictIdsRef.current.add(c.id);
          const [y, m, d] = c.date.split("-");
          toast.error(
            `PIX pago sem horário: ${c.name} (${c.phone}) pagou R$ ${c.amount.toFixed(2).replace(".", ",")} por ${c.courtName} em ${d}/${m}/${y} às ${c.time.split(", ")[0]}, mas o horário já estava ocupado. Devolva o valor ou remarque.`,
            { duration: Infinity }
          );
        });

      // Detectar novos agendamentos confirmados (cliente pagou via PIX) e tocar som
      const currentConfirmedIds = new Set(
        data.filter((b) => b.status === "confirmado").map((b) => b.id)
      );
      if (knownConfirmedIdsRef.current === null) {
        // Primeiro carregamento: apenas memoriza, não toca som
        knownConfirmedIdsRef.current = currentConfirmedIds;
      } else {
        const newConfirmed = [...currentConfirmedIds].filter(
          (id) => !knownConfirmedIdsRef.current!.has(id)
        );
        if (newConfirmed.length > 0) {
          playNotificationSound();
          toast.success(
            newConfirmed.length === 1
              ? "Novo agendamento confirmado via PIX!"
              : `${newConfirmed.length} novos agendamentos confirmados via PIX!`
          );
        }
        knownConfirmedIdsRef.current = currentConfirmedIds;
      }

      setBookings(data);
    } catch {
      toast.error("Erro ao carregar agendamentos");
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshBlockedSlots = useCallback(async () => {
    try {
      const [data, recurring] = await Promise.all([
        getBlockedSlots(selectedDate),
        getRecurringBlockedSlots(),
      ]);
      setBlockedSlots(data);
      setRecurringBlockedSlots(recurring);
    } catch {
      // silent
    }
  }, [selectedDate]);

  const refreshSubscribers = useCallback(async () => {
    setSubscribersLoading(true);
    try {
      const data = await getMonthlySubscribers();
      setSubscribers(data);
    } catch {
      toast.error("Erro ao carregar mensalistas");
    } finally {
      setSubscribersLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authenticated) {
      refreshBlockedSlots();
      refreshSubscribers();
    }
  }, [authenticated, refreshBlockedSlots, refreshSubscribers]);

  // Auto-renovação: ao logar, garante 6 meses de bookings à frente para cada mensalista ativo
  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    (async () => {
      try {
        const created = await ensureSubscriberBookings(6);
        if (!cancelled && created > 0) {
          await refreshBookings();
          toast.success(`Renovação automática: ${created} agendamento(s) gerado(s).`);
        }
      } catch (err) {
        console.error("Erro na renovação automática:", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authenticated, refreshBookings]);

  const isSlotBlocked = (courtId: string, time: string): boolean => {
    return blockedSlots[courtId]?.has(time) || false;
  };

  const isSlotBlockedRecurring = (courtId: string, time: string): boolean => {
    return recurringBlockedSlots[courtId]?.has(time) || false;
  };

  const handleToggleBlock = async (courtId: string, time: string) => {
    try {
      if (blockType === "recurring") {
        if (isSlotBlockedRecurring(courtId, time)) {
          await unblockSlotRecurring(courtId, time);
          toast.success(`Bloqueio permanente removido de ${formatSlotRange(time)}!`);
        } else {
          await blockSlotRecurring(courtId, time);
          toast.success(`Horário ${formatSlotRange(time)} bloqueado em todos os dias!`);
        }
      } else {
        if (isSlotBlocked(courtId, time) && !isSlotBlockedRecurring(courtId, time)) {
          await unblockSlot(courtId, selectedDate, time);
          toast.success(`Horário ${formatSlotRange(time)} desbloqueado!`);
        } else if (isSlotBlockedRecurring(courtId, time)) {
          toast.error("Esse horário tem bloqueio permanente. Desabilite no modo Permanente.");
          return;
        } else {
          await blockSlot(courtId, selectedDate, time);
          toast.success(`Horário ${formatSlotRange(time)} bloqueado!`);
        }
      }
      await refreshBlockedSlots();
    } catch {
      toast.error("Erro ao alterar bloqueio");
    }
  };

  // Slots bloqueados apenas para a data específica (excluindo os permanentes)
  const getDateOnlyBlockedSet = (courtId: string): Set<string> => {
    const merged = blockedSlots[courtId] || new Set<string>();
    const recurring = recurringBlockedSlots[courtId] || new Set<string>();
    const result = new Set<string>();
    merged.forEach((t) => {
      if (!recurring.has(t)) result.add(t);
    });
    return result;
  };

  const isAllBlocked = (courtId: string): boolean => {
    const target = blockType === "recurring"
      ? (recurringBlockedSlots[courtId] || new Set<string>())
      : getDateOnlyBlockedSet(courtId);
    return timeSlots.every((t) => target.has(t));
  };

  const handleToggleBlockAll = async (courtId: string) => {
    try {
      if (blockType === "recurring") {
        const courtRec = recurringBlockedSlots[courtId];
        const allBlocked = courtRec && timeSlots.every((t) => courtRec.has(t));
        if (allBlocked) {
          await unblockAllSlotsRecurring(courtId);
          toast.success("Todos os horários desbloqueados (permanente)!");
        } else {
          await blockAllSlotsRecurring(courtId);
          toast.success("Todos os horários bloqueados permanentemente!");
        }
      } else {
        const dateOnly = getDateOnlyBlockedSet(courtId);
        const allBlocked = timeSlots.every((t) => dateOnly.has(t));
        if (allBlocked) {
          await unblockAllSlots(courtId, selectedDate);
          toast.success("Todos os horários desbloqueados nesta data!");
        } else {
          await blockAllSlots(courtId, selectedDate);
          toast.success("Todos os horários bloqueados nesta data!");
        }
      }
      await refreshBlockedSlots();
    } catch {
      toast.error("Erro ao alterar bloqueio");
    }
  };

  const weekdayLabels = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

  const toggleMonthlyWeekday = (day: number) => {
    setMonthlyWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const toggleMonthlyTime = (time: string) => {
    setMonthlyTimes((prev) =>
      prev.includes(time) ? prev.filter((t) => t !== time) : [...prev, time].sort()
    );
  };

  const handleMonthlyBooking = async () => {
    if (!monthlyCourtId || !monthlyName.trim() || !monthlyPhone.trim() || monthlyWeekdays.length === 0 || monthlyTimes.length === 0) {
      toast.error("Preencha todos os campos!");
      return;
    }
    if (monthlyTimes.length < 2) {
      toast.error("Selecione pelo menos 2 horários (mínimo 1 hora)!");
      return;
    }

    setMonthlySubmitting(true);
    try {
      const [yearStr, monthStr] = monthlyMonth.split("-");
      const year = parseInt(yearStr, 10);
      const month = parseInt(monthStr, 10) - 1;
      const daysInMonth = getDaysInMonth(new Date(year, month));
      const cName = courtNames[monthlyCourtId];
      const timeDisplay = monthlyTimes.join(", ");

      // 1. Criar o registro do mensalista
      const priceValue = parseFloat(monthlyPrice.replace(",", ".")) || 0;
      const subscriber = await addMonthlySubscriber({
        name: monthlyName.trim(),
        phone: monthlyPhone,
        courtId: monthlyCourtId,
        courtName: cName,
        sport: monthlyCourtId !== "society" ? (monthlySport || undefined) : undefined,
        weekdays: monthlyWeekdays,
        times: monthlyTimes,
        month: monthlyMonth,
        price: priceValue,
      });

      // 2. Criar bookings vinculados ao mensalista
      let created = 0;
      for (let day = 1; day <= daysInMonth; day++) {
        const d = new Date(year, month, day);
        const weekday = getDay(d);
        if (!monthlyWeekdays.includes(weekday)) continue;

        const dateStr = format(d, "yyyy-MM-dd");
        await addBookingForSubscriber({
          courtId: monthlyCourtId,
          courtName: cName,
          sport: monthlyCourtId !== "society" ? (monthlySport || undefined) : undefined,
          date: dateStr,
          time: timeDisplay,
          name: monthlyName.trim(),
          phone: monthlyPhone,
        }, subscriber.id);
        created++;
      }

      // Auto-popular os próximos 6 meses (renovação automática inicial)
      const extra = await ensureSubscriberBookings(6);
      await refreshBookings();
      await refreshSubscribers();
      setShowMonthly(false);
      setMonthlyCourtId("");
      setMonthlyName("");
      setMonthlyPhone("");
      setMonthlySport(null);
      setMonthlyWeekdays([]);
      setMonthlyTimes([]);
      setMonthlyPrice("");
      toast.success(`Mensalista cadastrado com ${created + extra} agendamento(s) (renovação automática ativa).`);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "Erro ao criar agendamentos mensais");
    } finally {
      setMonthlySubmitting(false);
    }
  };

  const handleCancelNow = async () => {
    if (!cancelTarget) return;
    setCancelLoading(true);
    try {
      await deleteMonthlySubscriber(cancelTarget.id);
      await Promise.all([refreshSubscribers(), refreshBookings()]);
      setCancelTarget(null);
      toast.success("Mensalista encerrado e agendamentos removidos.");
    } catch {
      toast.error("Erro ao encerrar mensalista");
    } finally {
      setCancelLoading(false);
    }
  };

  const handleCancelEndOfMonth = async () => {
    if (!cancelTarget) return;
    setCancelLoading(true);
    try {
      await endSubscriberAtMonthEnd(cancelTarget.id);
      await Promise.all([refreshSubscribers(), refreshBookings()]);
      setCancelTarget(null);
      toast.success("Mensalista encerra no fim do mês — não vai mais renovar.");
    } catch {
      toast.error("Erro ao encerrar mensalista");
    } finally {
      setCancelLoading(false);
    }
  };

  useEffect(() => {
    if (authenticated) {
      refreshBookings();
    }
  }, [authenticated, refreshBookings]);

  // Auto-refresh a cada 2 minutos
  useEffect(() => {
    if (!authenticated) return;
    const interval = setInterval(refreshBookings, 120000);
    return () => clearInterval(interval);
  }, [authenticated, refreshBookings]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) return;
    setAuthLoading(true);
    setAuthError("");
    try {
      const result = await loginAdmin(email, password);
      if (result.ok === true) {
        setAuthenticated(true);
      } else {
        setAuthError(result.error);
        setPassword("");
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    clearSession();
    setAuthenticated(false);
    setEmail("");
    setPassword("");
    toast.success("Sessão encerrada");
  };

  const handleConfirmSubscriberMonth = async () => {
    if (!confirmMonthTarget) return;
    const { sub, monthYM } = confirmMonthTarget;
    const targets = bookings.filter(
      (b) =>
        b.monthlySubscriberId === sub.id &&
        b.status === "pendente" &&
        b.date.slice(0, 7) === monthYM
    );
    if (targets.length === 0) {
      setConfirmMonthTarget(null);
      return;
    }
    setConfirmMonthLoading(true);
    try {
      await Promise.all(targets.map((b) => updateBookingStatus(b.id, "confirmado")));
      await refreshBookings();
      setConfirmMonthTarget(null);
      toast.success(`${targets.length} agendamento(s) do mês confirmado(s)!`);
    } catch {
      toast.error("Erro ao confirmar pagamento do mês");
    } finally {
      setConfirmMonthLoading(false);
    }
  };

  const handleStatus = async (id: string, status: Booking["status"]) => {
    try {
      await updateBookingStatus(id, status);
      await refreshBookings();
      toast.success(status === "confirmado" ? "Agendamento confirmado!" : "Agendamento cancelado.");
    } catch {
      toast.error("Erro ao atualizar status");
    }
  };

  const formatPhone = (value: string): string => {
    const digits = value.replace(/\D/g, "").slice(0, 11);
    if (digits.length <= 2) return digits;
    if (digits.length <= 7) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  };

  const toggleManualSlot = (courtId: string, courtName: string, time: string) => {
    setManualSlots((prev) => {
      if (prev.courtId && prev.courtId !== courtId) {
        toast.info(`Seleção movida para ${courtName}`);
        return { courtId, times: [time] };
      }
      const has = prev.times.includes(time);
      const newTimes = has
        ? prev.times.filter((t) => t !== time)
        : [...prev.times, time].sort();
      return { courtId: newTimes.length > 0 ? courtId : "", times: newTimes };
    });
  };

  const clearManualSlots = () => setManualSlots({ courtId: "", times: [] });

  const openManualBooking = (courtId: string, courtName: string, times: string[]) => {
    setManualBooking({ courtId, courtName, times });
    setManualName("");
    setManualPhone("");
    // Quadra com um esporte só (Tênis) já vem marcada.
    const allowed = sportsForCourt(courtId);
    setManualSport(courtId !== "society" && allowed.length === 1 ? allowed[0] : null);
    setManualPrice("");
  };

  const handleManualBooking = async () => {
    if (!manualBooking || !manualName.trim() || !manualPhone.trim()) {
      toast.error("Preencha nome e telefone!");
      return;
    }
    const priceNum = manualPrice.trim()
      ? parseFloat(manualPrice.replace(",", "."))
      : undefined;
    if (manualPrice.trim() && (!Number.isFinite(priceNum) || (priceNum as number) < 0)) {
      toast.error("Valor inválido!");
      return;
    }
    setManualSubmitting(true);
    try {
      await addManualBooking({
        courtId: manualBooking.courtId,
        courtName: manualBooking.courtName,
        sport: manualBooking.courtId !== "society" ? (manualSport || undefined) : undefined,
        date: selectedDate,
        time: manualBooking.times.join(", "),
        name: manualName.trim(),
        phone: manualPhone,
        price: priceNum,
      });
      await refreshBookings();
      setManualBooking(null);
      clearManualSlots();
      toast.success("Agendamento criado e confirmado!");
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "Erro ao criar agendamento");
    } finally {
      setManualSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm("Tem certeza que deseja excluir este agendamento?")) return;
    try {
      await deleteBooking(id);
      await refreshBookings();
      toast.success("Agendamento excluído.");
    } catch {
      toast.error("Erro ao excluir agendamento");
    }
  };

  const formatBookingTime = (time: string): string => {
    const slots = time.split(",").map((s) => s.trim()).filter(Boolean);
    if (slots.length === 0) return time;
    if (slots.length === 1) return formatSlotRange(slots[0]);
    const sorted = [...slots].sort();
    const toMin = (t: string) => {
      const [h, m] = t.split(":").map(Number);
      return h * 60 + m;
    };
    const mins = sorted.map(toMin);
    const consecutive = mins.every((m, i) => i === 0 || m === mins[i - 1] + 30);
    if (consecutive) {
      const endMin = mins[mins.length - 1] + 30;
      const eh = String(Math.floor(endMin / 60) % 24).padStart(2, "0");
      const em = String(endMin % 60).padStart(2, "0");
      return `${sorted[0]} às ${eh}:${em}`;
    }
    return sorted.map(formatSlotRange).join(", ");
  };

  const formatDateHeader = (dateStr: string): string => {
    const todayStr = format(new Date(), "yyyy-MM-dd");
    const tomorrowStr = format(addDays(new Date(), 1), "yyyy-MM-dd");
    const yesterdayStr = format(addDays(new Date(), -1), "yyyy-MM-dd");
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    const formatted = format(dt, "dd/MM/yyyy");
    const weekday = format(dt, "EEEE", { locale: ptBR });
    if (dateStr === todayStr) return `Hoje • ${formatted}`;
    if (dateStr === tomorrowStr) return `Amanhã • ${formatted}`;
    if (dateStr === yesterdayStr) return `Ontem • ${formatted}`;
    return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} • ${formatted}`;
  };

  const matchesSearch = (b: Booking, sub?: MonthlySubscriber): boolean => {
    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    const name = sub?.name || b.name;
    const phone = sub?.phone || b.phone;
    return (
      name.toLowerCase().includes(term) ||
      phone.includes(term) ||
      b.courtName.toLowerCase().includes(term) ||
      b.date.includes(term)
    );
  };

  // Avulsos (sem mensalista) agrupados por data
  const avulsoGrouped = (() => {
    const filtered = bookings
      .filter((b) => !b.monthlySubscriberId)
      .filter((b) => filter === "todos" || b.status === filter)
      .filter((b) => matchesSearch(b));
    const today = format(new Date(), "yyyy-MM-dd");
    const groups = new Map<string, Booking[]>();
    filtered.forEach((b) => {
      if (!groups.has(b.date)) groups.set(b.date, []);
      groups.get(b.date)!.push(b);
    });
    const dates = Array.from(groups.keys()).sort((a, b) => {
      if (a === today) return -1;
      if (b === today) return 1;
      const aFuture = a >= today;
      const bFuture = b >= today;
      if (aFuture && !bFuture) return -1;
      if (!aFuture && bFuture) return 1;
      if (aFuture && bFuture) return a.localeCompare(b);
      return b.localeCompare(a);
    });
    return dates.map((date) => ({
      date,
      bookings: groups.get(date)!.sort((a, b) => {
        const aT = a.time.split(",")[0].trim();
        const bT = b.time.split(",")[0].trim();
        return aT.localeCompare(bT);
      }),
    }));
  })();

  // Mensalistas agrupados por (mensalista + mês)
  type SubMonthGroup = {
    key: string;
    sub: MonthlySubscriber;
    monthYM: string;
    confirmed: number;
    pending: number;
    cancelled: number;
  };
  const subscriberMonths: SubMonthGroup[] = (() => {
    const map = new Map<string, SubMonthGroup>();
    bookings
      .filter((b) => b.monthlySubscriberId)
      .filter((b) => filter === "todos" || b.status === filter)
      .forEach((b) => {
        const sub = subscribers.find((s) => s.id === b.monthlySubscriberId);
        if (!sub) return;
        if (!matchesSearch(b, sub)) return;
        const monthYM = b.date.slice(0, 7);
        const key = `${sub.id}|${monthYM}`;
        if (!map.has(key)) {
          map.set(key, { key, sub, monthYM, confirmed: 0, pending: 0, cancelled: 0 });
        }
        const g = map.get(key)!;
        if (b.status === "confirmado") g.confirmed++;
        else if (b.status === "pendente") g.pending++;
        else g.cancelled++;
      });
    return Array.from(map.values()).sort((a, b) => {
      if (a.monthYM !== b.monthYM) return a.monthYM.localeCompare(b.monthYM);
      return a.sub.name.localeCompare(b.sub.name);
    });
  })();

  // Sessões (não canceladas) e valor a cobrar de um mensalista num mês.
  // Mês em que o dia da semana cai 5 vezes tem uma sessão a mais e custa mais.
  const getSubscriberMonth = (sub: MonthlySubscriber, monthYM: string) => {
    const sessions = bookings.filter(
      (b) =>
        b.monthlySubscriberId === sub.id &&
        b.status !== "cancelado" &&
        b.date.slice(0, 7) === monthYM
    ).length;
    return { sessions, value: subscriberValueForSessions(sub, sessions) };
  };
  const formatMoney = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;

  const stats = {
    total: bookings.length,
    pendente: bookings.filter((b) => b.status === "pendente").length,
    confirmado: bookings.filter((b) => b.status === "confirmado").length,
    cancelado: bookings.filter((b) => b.status === "cancelado").length,
  };

  // Calcular receita de um booking confirmado
  const getBookingRevenue = (b: Booking): number => {
    // Valor digitado manualmente pelo admin (ou pago no PIX). Zero é válido:
    // significa reserva gratuita e não pode cair no preço de tabela.
    if (b.price != null) return b.price;
    // Mensalista: o valor cadastrado vale 4 semanas, então cada sessão tem um
    // valor fixo. Mês de 5 semanas tem uma sessão a mais e rende mais.
    // Mensalista com valor zero (ex.: aulas) não entra no caixa.
    // Reserva de mensalista NUNCA usa o preço de tabela: vale só o que o admin
    // cadastrou. Se o cadastro não estiver na lista (carregando, falha ao buscar
    // ou mensalista removido), conta zero em vez de inflar o caixa.
    if (b.monthlySubscriberId) {
      const sub = subscribers.find((s) => s.id === b.monthlySubscriberId);
      return sub ? subscriberSessionPrice(sub) : 0;
    }
    if (b.courtId === "society") {
      // Society: tenta inferir pelo número de slots
      const slots = b.time.split(", ").length;
      if (slots >= 4) return 180;
      if (slots >= 3) return 140;
      return 100;
    }
    if (b.courtId === "tenis") {
      // Tênis: preço varia por horário (R$50/h até 18h, R$70/h depois)
      return calcTenisPrice(b.time.split(", "));
    }
    // Quadras: R$ 45/h = R$ 22.50 por slot de 30min
    const pricePerHour = parseInt((courtPrices[b.courtId] || "R$ 45").replace(/\D/g, ""), 10);
    const slots = b.time.split(", ").length;
    return (pricePerHour / 2) * slots;
  };

  const confirmedBookings = bookings.filter((b) => b.status === "confirmado");

  // Helpers para somar receita filtrando por escopo (geral, quadras, society, tênis)
  const isSocietyBooking = (b: Booking) => b.courtId === "society";
  const isTenisBooking = (b: Booking) => b.courtId === "tenis";
  const sumRevenue = (list: Booking[]) => list.reduce((sum, b) => sum + getBookingRevenue(b), 0);

  // Receita por período — total geral (quadras + society)
  const today = format(new Date(), "yyyy-MM-dd");
  const revenueToday = sumRevenue(confirmedBookings.filter((b) => b.date === today));
  const revenueSelectedDate = sumRevenue(confirmedBookings.filter((b) => b.date === selectedDate));
  const revenueTotal = sumRevenue(confirmedBookings);

  // Receita só das quadras de areia (quadra-01..05): Society e Tênis têm caixa próprio
  const courtsOnly = confirmedBookings.filter((b) => !isSocietyBooking(b) && !isTenisBooking(b));
  const revenueCourtsToday = sumRevenue(courtsOnly.filter((b) => b.date === today));
  const revenueCourtsSelected = sumRevenue(courtsOnly.filter((b) => b.date === selectedDate));
  const revenueCourtsTotal = sumRevenue(courtsOnly);

  // Receita só do Campo Society
  const societyOnly = confirmedBookings.filter((b) => isSocietyBooking(b));
  const revenueSocietyToday = sumRevenue(societyOnly.filter((b) => b.date === today));
  const revenueSocietySelected = sumRevenue(societyOnly.filter((b) => b.date === selectedDate));
  const revenueSocietyTotal = sumRevenue(societyOnly);

  // Receita só da Quadra de Tênis
  const tenisOnly = confirmedBookings.filter((b) => isTenisBooking(b));
  const revenueTenisToday = sumRevenue(tenisOnly.filter((b) => b.date === today));
  const revenueTenisSelected = sumRevenue(tenisOnly.filter((b) => b.date === selectedDate));

  // Receita do mês selecionado (Caixa: substitui o "Total" e alimenta o histórico)
  const inSelectedMonth = (b: Booking) => b.date.slice(0, 7) === selectedMonth;
  const monthGeneralBookings = confirmedBookings.filter(inSelectedMonth);
  const monthCourtsBookings = courtsOnly.filter(inSelectedMonth);
  const monthSocietyBookings = societyOnly.filter(inSelectedMonth);
  const monthTenisBookings = tenisOnly.filter(inSelectedMonth);
  const revenueMonthGeneral = sumRevenue(monthGeneralBookings);
  const revenueMonthCourts = sumRevenue(monthCourtsBookings);
  const revenueMonthSociety = sumRevenue(monthSocietyBookings);
  const revenueMonthTenis = sumRevenue(monthTenisBookings);

  // Tênis: horas jogadas no mês, separadas pela tarifa (até 18h / 18h em diante)
  const tenisMonthHours = monthTenisBookings.reduce(
    (acc, b) => {
      b.time.split(", ").filter(Boolean).forEach((t) => {
        if (t >= "18:00") acc.night += 0.5;
        else acc.day += 0.5;
      });
      return acc;
    },
    { day: 0, night: 0 }
  );
  const formatHours = (h: number) =>
    Number.isInteger(h) ? `${h}h` : `${Math.floor(h)}h30`;

  // Histórico mensal: agrupa todos os confirmados por YYYY-MM
  const monthlyHistory = (() => {
    const groups = new Map<string, { general: Booking[]; courts: Booking[]; society: Booking[]; tenis: Booking[] }>();
    confirmedBookings.forEach((b) => {
      const key = b.date.slice(0, 7);
      if (!groups.has(key)) groups.set(key, { general: [], courts: [], society: [], tenis: [] });
      const g = groups.get(key)!;
      g.general.push(b);
      if (isSocietyBooking(b)) g.society.push(b);
      else if (isTenisBooking(b)) g.tenis.push(b);
      else g.courts.push(b);
    });
    return Array.from(groups.entries())
      .map(([ym, g]) => ({
        ym,
        total: sumRevenue(g.general),
        courts: sumRevenue(g.courts),
        society: sumRevenue(g.society),
        tenis: sumRevenue(g.tenis),
        count: g.general.length,
      }))
      .sort((a, b) => b.ym.localeCompare(a.ym));
  })();

  // Receita por quadra (apenas as 5 quadras de areia, sem society e sem tênis)
  const revenueByCourtSelected = courtIds
    .filter((cId) => cId !== "society" && cId !== "tenis")
    .map((cId) => {
      const courtBookings = confirmedBookings.filter(
        (b) => b.courtId === cId && b.date === selectedDate
      );
      return {
        courtId: cId,
        courtName: courtNames[cId],
        count: courtBookings.length,
        revenue: sumRevenue(courtBookings),
      };
    });

  // Get bookings for a specific court and date
  const getCourtBookings = (courtId: string, date: string) => {
    return bookings.filter(
      (b) => b.courtId === courtId && b.date === date && b.status !== "cancelado"
    );
  };

  // Get booking for a specific slot
  const getSlotBooking = (courtId: string, date: string, time: string) => {
    return bookings.find(
      (b) => b.courtId === courtId && b.date === date && b.time.includes(time) && b.status !== "cancelado"
    );
  };

  // Date navigation
  const dateObj = new Date(selectedDate + "T12:00:00");
  const prevDate = () => {
    const d = new Date(dateObj);
    d.setDate(d.getDate() - 1);
    setSelectedDate(format(d, "yyyy-MM-dd"));
  };
  const nextDate = () => {
    const d = new Date(dateObj);
    d.setDate(d.getDate() + 1);
    setSelectedDate(format(d, "yyyy-MM-dd"));
  };

  // Month navigation (Caixa)
  const monthObj = new Date(parseInt(selectedMonth.slice(0, 4), 10), parseInt(selectedMonth.slice(5, 7), 10) - 1, 1);
  const prevMonth = () => {
    const d = new Date(monthObj);
    d.setMonth(d.getMonth() - 1);
    setSelectedMonth(format(d, "yyyy-MM"));
  };
  const nextMonth = () => {
    const d = new Date(monthObj);
    d.setMonth(d.getMonth() + 1);
    setSelectedMonth(format(d, "yyyy-MM"));
  };

  // Login screen
  if (!authenticated) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <div className="pt-24 pb-16 px-4 flex items-center justify-center min-h-screen">
          <motion.div
            className="w-full max-w-sm"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <div className="glass-card rounded-2xl p-8 text-center">
              <div className="w-16 h-16 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto mb-6">
                <Lock className="w-8 h-8 text-primary" />
              </div>
              <h1 className="text-3xl font-display tracking-wide mb-2">ADMIN</h1>
              <p className="text-sm text-muted-foreground font-body mb-6">
                Digite seu email e senha para acessar
              </p>
              <form onSubmit={handleLogin} className="space-y-4">
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setAuthError(""); }}
                  placeholder="Email"
                  className="h-12 font-body rounded-xl"
                  autoFocus
                  autoComplete="email"
                />
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setAuthError(""); }}
                  placeholder="Senha"
                  className="h-12 font-body rounded-xl"
                  autoComplete="current-password"
                />
                {authError && (
                  <p className="text-sm text-destructive font-body">{authError}</p>
                )}
                <Button
                  type="submit"
                  disabled={authLoading || !email.trim() || !password.trim()}
                  className="w-full h-12 font-body font-semibold bg-primary text-primary-foreground hover:bg-primary/90 rounded-xl btn-animate hover:shadow-primary/20"
                >
                  {authLoading ? "Verificando..." : "Entrar"}
                </Button>
              </form>
            </div>
          </motion.div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="pt-20 sm:pt-24 pb-12 sm:pb-16 px-3 sm:px-4 max-w-7xl mx-auto">
        <div className="flex items-center justify-between mb-6 sm:mb-8">
          <motion.button
            onClick={() => navigate("/")}
            className="flex items-center gap-1.5 sm:gap-2 text-muted-foreground font-body text-sm hover:text-foreground transition-colors"
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
          >
            <ArrowLeft size={16} /> Voltar
          </motion.button>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowMonthly(true)}
              className="font-body gap-1.5 rounded-xl text-xs sm:text-sm"
            >
              <UserPlus size={14} /> <span className="hidden sm:inline">Mensalista</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={refreshBookings}
              disabled={loading}
              className="font-body gap-1.5 rounded-xl text-xs sm:text-sm"
            >
              {loading ? <Loader2 size={14} className="animate-spin" /> : <CalendarIcon size={14} />}
              Atualizar
            </Button>
            {pushStatus !== "unsupported" && (
              <Button
                variant="outline"
                size="sm"
                onClick={handlePushButton}
                disabled={pushBusy}
                className={cn(
                  "font-body gap-1.5 rounded-xl text-xs sm:text-sm",
                  pushStatus === "enabled" && "border-emerald-500/50 text-emerald-600 dark:text-emerald-400"
                )}
                title={pushStatus === "enabled" ? "Enviar um aviso de teste" : "Receber aviso a cada reserva paga"}
              >
                {pushBusy ? <Loader2 size={14} className="animate-spin" /> : pushStatus === "denied" ? <BellOff size={14} /> : <Bell size={14} />}
                {pushStatus === "enabled" ? "Testar aviso" : "Ativar avisos"}
              </Button>
            )}
            {pushStatus === "enabled" && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleDisablePush}
                disabled={pushBusy}
                className="font-body rounded-xl text-xs px-2 text-muted-foreground"
                title="Parar de receber avisos neste aparelho"
              >
                <BellOff size={14} />
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={handleLogout}
              className="font-body gap-1.5 sm:gap-2 rounded-xl text-xs sm:text-sm"
            >
              <LogOut size={14} /> Sair
            </Button>
          </div>
        </div>

        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
          <h1 className="text-2xl sm:text-3xl md:text-5xl font-display tracking-wide mb-1 sm:mb-2">
            PAINEL <span className="text-primary">ADMIN</span>
          </h1>
          <p className="text-muted-foreground font-body text-sm sm:text-base mb-4 sm:mb-6">
            Gerencie os agendamentos da arena
          </p>

          {/* Stats */}
          <div className="grid grid-cols-4 gap-2 sm:gap-3 mb-4 sm:mb-6">
            {[
              { label: "Total", value: stats.total, color: "text-foreground" },
              { label: "Pendentes", value: stats.pendente, color: "text-amber-500" },
              { label: "Confirmados", value: stats.confirmado, color: "text-emerald-500" },
              { label: "Cancelados", value: stats.cancelado, color: "text-red-500" },
            ].map((stat) => (
              <div key={stat.label} className="glass-card rounded-lg sm:rounded-xl p-2 sm:p-4 text-center">
                <p className={`text-lg sm:text-2xl font-display ${stat.color}`}>{stat.value}</p>
                <p className="text-[10px] sm:text-xs font-body text-muted-foreground">{stat.label}</p>
              </div>
            ))}
          </div>

          {/* Tab switcher */}
          <div className="flex gap-2 mb-4 sm:mb-6">
            <button
              onClick={() => setTab("quadras")}
              className={cn(
                "flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl text-xs sm:text-sm font-body font-medium transition-all",
                tab === "quadras"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              )}
            >
              <LayoutGrid size={14} /> Quadras
            </button>
            <button
              onClick={() => setTab("lista")}
              className={cn(
                "flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl text-xs sm:text-sm font-body font-medium transition-all",
                tab === "lista"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              )}
            >
              <List size={14} /> Lista
            </button>
            <button
              onClick={() => setTab("caixa")}
              className={cn(
                "flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl text-xs sm:text-sm font-body font-medium transition-all",
                tab === "caixa"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              )}
            >
              <DollarSign size={14} /> Caixa
            </button>
            <button
              onClick={() => setTab("mensalistas")}
              className={cn(
                "flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl text-xs sm:text-sm font-body font-medium transition-all",
                tab === "mensalistas"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              )}
            >
              <Users size={14} /> Mensalistas
            </button>
          </div>

          {loading && (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
              <span className="ml-2 text-sm font-body text-muted-foreground">Carregando...</span>
            </div>
          )}

          {/* =================== TAB: QUADRAS (Todas) =================== */}
          {tab === "quadras" && !loading && (
            <div className="space-y-6">
              {/* Date navigator */}
              <div className="flex items-center justify-center gap-2 sm:gap-3">
                <button
                  onClick={prevDate}
                  className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-all btn-animate"
                >
                  <ChevronLeft size={16} />
                </button>
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg sm:rounded-xl bg-card border border-border hover:border-primary/50 transition-colors min-w-0 justify-center"
                    >
                      <CalendarIcon size={14} className="text-primary shrink-0" />
                      <span className="font-body text-xs sm:text-sm font-medium text-foreground whitespace-nowrap">
                        {format(dateObj, "dd 'de' MMM, yyyy", { locale: ptBR })}
                      </span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="center">
                    <CalendarUI
                      mode="single"
                      selected={dateObj}
                      onSelect={(d) => { if (d) setSelectedDate(format(d, "yyyy-MM-dd")); }}
                      locale={ptBR}
                      className="pointer-events-auto"
                    />
                  </PopoverContent>
                </Popover>
                <button
                  onClick={nextDate}
                  className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-all btn-animate"
                >
                  <ChevronRight size={16} />
                </button>
              </div>

              {/* Block mode toggle */}
              <div className="flex justify-center">
                <button
                  onClick={() => setBlockMode(!blockMode)}
                  className={cn(
                    "flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-body font-medium transition-all",
                    blockMode
                      ? "bg-red-500 text-white shadow-sm"
                      : "bg-muted text-muted-foreground hover:bg-muted/80"
                  )}
                >
                  {blockMode ? <Unlock size={14} /> : <Ban size={14} />}
                  {blockMode ? "Sair do modo bloqueio" : "Bloquear horários"}
                </button>
              </div>

              {blockMode && (
                <div className="space-y-2">
                  {/* Tipo de bloqueio */}
                  <div className="flex justify-center gap-2">
                    <button
                      onClick={() => setBlockType("date")}
                      className={cn(
                        "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-body font-medium transition-all",
                        blockType === "date"
                          ? "bg-red-500 text-white"
                          : "bg-muted text-muted-foreground hover:bg-muted/80"
                      )}
                    >
                      <CalendarOnly size={12} />
                      Apenas nesta data
                    </button>
                    <button
                      onClick={() => setBlockType("recurring")}
                      className={cn(
                        "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-body font-medium transition-all",
                        blockType === "recurring"
                          ? "bg-red-500 text-white"
                          : "bg-muted text-muted-foreground hover:bg-muted/80"
                      )}
                    >
                      <Repeat size={12} />
                      Permanente (todos os dias)
                    </button>
                  </div>
                  <p className="text-center text-xs font-body text-red-500">
                    {blockType === "recurring"
                      ? "Clique para bloquear/desbloquear permanentemente em TODAS as datas."
                      : "Clique nos horários livres para bloquear/desbloquear apenas nesta data."}
                  </p>
                </div>
              )}

              {/* All courts grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
                {courtIds.map((cId) => {
                  const cName = courtNames[cId];
                  const cBookings = getCourtBookings(cId, selectedDate);
                  const pendingBookings = cBookings.filter((b) => b.status === "pendente");

                  return (
                    <motion.div
                      key={cId}
                      className="glass-card rounded-xl sm:rounded-2xl overflow-hidden"
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                    >
                      {/* Court header */}
                      <div className="bg-primary/10 px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="font-display text-base sm:text-lg text-foreground">{cName}</h3>
                          <p className="text-[9px] sm:text-[10px] font-body text-muted-foreground">
                            {cBookings.length} horário(s) ocupado(s)
                            {blockedSlots[cId] && blockedSlots[cId].size > 0 && (
                              <span className="text-red-500 ml-1">• {blockedSlots[cId].size} bloqueado(s)</span>
                            )}
                          </p>
                        </div>
                        {blockMode ? (
                          <button
                            onClick={() => handleToggleBlockAll(cId)}
                            className={cn(
                              "text-[9px] sm:text-[10px] font-body font-medium px-2 py-1 rounded-lg transition-all shrink-0",
                              isAllBlocked(cId)
                                ? "bg-red-500/20 text-red-500 hover:bg-red-500/30"
                                : "bg-muted text-muted-foreground hover:bg-muted/80"
                            )}
                          >
                            {isAllBlocked(cId)
                              ? (blockType === "recurring" ? "Desbloquear tudo (perm.)" : "Desbloquear tudo")
                              : (blockType === "recurring" ? "Bloquear tudo (perm.)" : "Bloquear tudo")}
                          </button>
                        ) : manualSlots.courtId === cId && manualSlots.times.length > 0 ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              onClick={clearManualSlots}
                              className="text-[9px] sm:text-[10px] font-body font-medium px-2 py-1 rounded-lg bg-muted text-muted-foreground hover:bg-muted/80 transition-all"
                            >
                              Limpar
                            </button>
                            <button
                              onClick={() => openManualBooking(cId, cName, manualSlots.times)}
                              className="text-[9px] sm:text-[10px] font-body font-medium px-2 py-1 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-all"
                            >
                              Reservar ({manualSlots.times.length})
                            </button>
                          </div>
                        ) : null}
                      </div>

                      {/* Time slots grid */}
                      <div className="p-2 sm:p-3">
                        <div className="grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-3 md:grid-cols-4 gap-1 sm:gap-1.5">
                          {timeSlots.map((time) => {
                            const booking = getSlotBooking(cId, selectedDate, time);
                            const isBooked = !!booking;
                            const isPendente = booking?.status === "pendente";
                            const isConfirmado = booking?.status === "confirmado";
                            const blocked = isSlotBlocked(cId, time);
                            const blockedRecurring = isSlotBlockedRecurring(cId, time);
                            const isManualSelected =
                              manualSlots.courtId === cId && manualSlots.times.includes(time);

                            const handleCancelBooking = (e: React.MouseEvent) => {
                              e.stopPropagation();
                              if (!booking) return;
                              const confirmMsg = isPendente
                                ? `Cancelar agendamento pendente de ${booking.name}?`
                                : `Cancelar agendamento CONFIRMADO de ${booking.name}? O horário ficará livre.`;
                              if (!window.confirm(confirmMsg)) return;
                              handleStatus(booking.id, "cancelado");
                            };

                            return (
                              <div
                                key={time}
                                onClick={() => {
                                  if (blockMode && !isBooked) {
                                    handleToggleBlock(cId, time);
                                  } else if (!isBooked && !blocked) {
                                    toggleManualSlot(cId, cName, time);
                                  }
                                }}
                                className={cn(
                                  "relative rounded-md sm:rounded-lg p-1 sm:p-1.5 text-center transition-all",
                                  isConfirmado
                                    ? "bg-emerald-100 dark:bg-emerald-900/30 border border-emerald-300 dark:border-emerald-700"
                                    : isPendente
                                    ? "bg-amber-100 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-700"
                                    : blockedRecurring
                                    ? "bg-purple-100 dark:bg-purple-900/30 border border-purple-300 dark:border-purple-700 cursor-pointer"
                                    : blocked
                                    ? "bg-red-100 dark:bg-red-900/30 border border-red-300 dark:border-red-700 cursor-pointer"
                                    : isManualSelected
                                    ? "bg-primary/15 border border-primary ring-1 ring-primary/40 cursor-pointer"
                                    : blockMode
                                    ? "bg-muted/50 border border-border/50 cursor-pointer hover:border-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                                    : "bg-muted/50 border border-border/50 cursor-pointer hover:border-primary/50 hover:bg-primary/5"
                                )}
                              >
                                <p className={cn(
                                  "font-body text-[10px] sm:text-xs font-semibold whitespace-nowrap",
                                  isConfirmado ? "text-emerald-700 dark:text-emerald-400"
                                    : isPendente ? "text-amber-700 dark:text-amber-400"
                                    : blockedRecurring ? "text-purple-700 dark:text-purple-400"
                                    : blocked ? "text-red-600 dark:text-red-400"
                                    : isManualSelected ? "text-primary"
                                    : "text-muted-foreground/50"
                                )}>
                                  {formatSlotRange(time)}
                                </p>
                                {isBooked ? (
                                  <div className="mt-0.5">
                                    <button
                                      type="button"
                                      onClick={handleCancelBooking}
                                      title="Cancelar agendamento"
                                      aria-label="Cancelar agendamento"
                                      className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-red-500/90 hover:bg-red-600 text-white flex items-center justify-center shadow-sm transition-colors"
                                    >
                                      <X size={10} strokeWidth={3} />
                                    </button>
                                    <p className="text-[9px] font-body text-foreground truncate font-medium">
                                      {booking.name.split(" ")[0]}
                                    </p>
                                    {booking.sport && (
                                      <p className="text-[8px] font-body text-primary truncate">
                                        {booking.sport}
                                      </p>
                                    )}
                                    <div className="flex items-center justify-center gap-0.5">
                                      {isPendente ? (
                                        <Clock size={8} className="text-amber-600 dark:text-amber-400" />
                                      ) : (
                                        <CheckCircle size={8} className="text-emerald-600 dark:text-emerald-400" />
                                      )}
                                      <span className={cn(
                                        "text-[8px] font-body",
                                        isPendente ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"
                                      )}>
                                        {isPendente ? "Pend." : "Conf."}
                                      </span>
                                    </div>
                                  </div>
                                ) : blockedRecurring ? (
                                  <div className="mt-0.5">
                                    <Repeat size={10} className="text-purple-500 dark:text-purple-400 mx-auto" />
                                    <p className="text-[8px] font-body text-purple-500 dark:text-purple-400 mt-0.5">
                                      Permanente
                                    </p>
                                  </div>
                                ) : blocked ? (
                                  <div className="mt-0.5">
                                    <Ban size={10} className="text-red-500 dark:text-red-400 mx-auto" />
                                    <p className="text-[8px] font-body text-red-500 dark:text-red-400 mt-0.5">
                                      Bloqueado
                                    </p>
                                  </div>
                                ) : isManualSelected ? (
                                  <p className="text-[9px] font-body text-primary font-semibold mt-0.5">
                                    <CheckCircle size={10} className="inline" /> Selecionado
                                  </p>
                                ) : (
                                  <p className="text-[9px] font-body text-muted-foreground/40 mt-0.5">
                                    <Plus size={10} className="inline" /> Livre
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Pending bookings for this court */}
                      {pendingBookings.length > 0 && (
                        <div className="px-2 sm:px-3 pb-2 sm:pb-3 space-y-1 sm:space-y-1.5">
                          <p className="text-[9px] sm:text-[10px] font-body font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider">
                            Pendentes
                          </p>
                          {pendingBookings.map((booking) => (
                            <div key={booking.id} className="flex items-center justify-between gap-1.5 sm:gap-2 bg-amber-50 dark:bg-amber-900/20 rounded-md sm:rounded-lg p-1.5 sm:p-2">
                              <div className="text-[9px] sm:text-[10px] font-body text-muted-foreground min-w-0">
                                <p className="text-foreground font-medium truncate">
                                  {booking.name} - {booking.time}
                                </p>
                                {booking.sport && (
                                  <p className="text-primary font-medium truncate">{booking.sport}</p>
                                )}
                                <p className="truncate">{booking.phone}</p>
                              </div>
                              <div className="flex gap-1 shrink-0">
                                <Button
                                  onClick={() => handleStatus(booking.id, "confirmado")}
                                  className="bg-emerald-600 text-white hover:bg-emerald-700 font-body rounded-md sm:rounded-lg text-[9px] sm:text-[10px] h-6 sm:h-7 px-1.5 sm:px-2 btn-animate"
                                  size="sm"
                                >
                                  <CheckCircle size={9} className="mr-0.5" /> Conf.
                                </Button>
                                <Button
                                  onClick={() => handleStatus(booking.id, "cancelado")}
                                  variant="outline"
                                  size="sm"
                                  className="text-destructive border-destructive/30 hover:bg-destructive/10 font-body rounded-md sm:rounded-lg text-[9px] sm:text-[10px] h-6 sm:h-7 px-1.5 sm:px-2 btn-animate"
                                >
                                  <XCircle size={9} className="mr-0.5" /> Canc.
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </motion.div>
                  );
                })}
              </div>

              {/* Date navigator (footer) */}
              <div className="flex items-center justify-center gap-2 sm:gap-3 pt-2">
                <button
                  onClick={prevDate}
                  className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-all btn-animate"
                >
                  <ChevronLeft size={16} />
                </button>
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg sm:rounded-xl bg-card border border-border hover:border-primary/50 transition-colors min-w-0 justify-center"
                    >
                      <CalendarIcon size={14} className="text-primary shrink-0" />
                      <span className="font-body text-xs sm:text-sm font-medium text-foreground whitespace-nowrap">
                        {format(dateObj, "dd 'de' MMM, yyyy", { locale: ptBR })}
                      </span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="center">
                    <CalendarUI
                      mode="single"
                      selected={dateObj}
                      onSelect={(d) => { if (d) setSelectedDate(format(d, "yyyy-MM-dd")); }}
                      locale={ptBR}
                      className="pointer-events-auto"
                    />
                  </PopoverContent>
                </Popover>
                <button
                  onClick={nextDate}
                  className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-all btn-animate"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          )}

          {/* =================== TAB: LISTA =================== */}
          {tab === "lista" && !loading && (
            <div>
              {/* Search + Filters */}
              <div className="flex flex-col gap-2 sm:gap-3 mb-4 sm:mb-6">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Buscar por nome, telefone, quadra..."
                    className="h-9 sm:h-10 pl-8 sm:pl-9 font-body rounded-xl text-xs sm:text-sm"
                  />
                </div>
                <div className="flex gap-1.5 sm:gap-2 overflow-x-auto pb-1 -mx-1 px-1">
                  {(["todos", "pendente", "confirmado", "cancelado"] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setFilter(f)}
                      className={cn(
                        "px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-body font-medium transition-all capitalize whitespace-nowrap shrink-0",
                        filter === f
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "bg-muted text-muted-foreground hover:bg-muted/80"
                      )}
                    >
                      {f}
                      {f !== "todos" && (
                        <span className="ml-1 sm:ml-1.5 opacity-60">
                          {stats[f as keyof typeof stats]}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {subscriberMonths.length === 0 && avulsoGrouped.length === 0 ? (
                <div className="text-center py-12 sm:py-20 text-muted-foreground font-body">
                  <p className="text-base sm:text-lg">Nenhum agendamento encontrado</p>
                  <p className="text-xs sm:text-sm mt-1">
                    {searchTerm ? "Tente buscar por outro termo" : "Os agendamentos aparecerão aqui"}
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  {subscriberMonths.length > 0 && (
                    <div>
                      <h2 className="flex items-center gap-2 font-display text-sm sm:text-base tracking-wide text-foreground mb-2 sm:mb-3">
                        <Repeat size={14} className="text-purple-600 dark:text-purple-400" />
                        Mensalistas — pagamentos por mês
                      </h2>
                      <div className="space-y-2">
                        {subscriberMonths.map((g) => {
                          const [yStr, mStr] = g.monthYM.split("-");
                          const monthLabel = format(
                            new Date(parseInt(yStr, 10), parseInt(mStr, 10) - 1, 1),
                            "MMMM 'de' yyyy",
                            { locale: ptBR }
                          );
                          const total = g.confirmed + g.pending;
                          const allPaid = g.pending === 0 && g.confirmed > 0;
                          const monthInfo = getSubscriberMonth(g.sub, g.monthYM);
                          return (
                            <motion.div
                              key={g.key}
                              className="glass-card rounded-xl p-3 sm:p-4"
                              initial={{ opacity: 0, y: 10 }}
                              animate={{ opacity: 1, y: 0 }}
                            >
                              <div className="flex flex-col gap-2.5">
                                <div className="flex items-start justify-between gap-2 flex-wrap">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="font-body font-semibold text-sm sm:text-base text-foreground capitalize">
                                        {monthLabel}
                                      </span>
                                      <span className="text-foreground/50">•</span>
                                      <span className="text-xs sm:text-sm font-body text-muted-foreground">
                                        {g.sub.courtName}
                                        {g.sub.sport && ` · ${g.sub.sport}`}
                                      </span>
                                    </div>
                                    <div className="text-xs sm:text-sm font-body text-muted-foreground mt-1">
                                      <span className="text-foreground/80 font-medium">{g.sub.name}</span>
                                      <span className="mx-2">•</span>
                                      <span>{g.sub.phone}</span>
                                    </div>
                                  </div>
                                  {allPaid ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-body font-medium text-emerald-700 bg-emerald-100 dark:text-emerald-300 dark:bg-emerald-900/30">
                                      <CheckCircle size={11} /> Pago
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-body font-medium text-amber-700 bg-amber-100 dark:text-amber-300 dark:bg-amber-900/30">
                                      <Clock size={11} /> {g.pending} pendente{g.pending === 1 ? "" : "s"}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <div className="text-xs sm:text-sm font-body text-muted-foreground">
                                    <span>Valor do mês: </span>
                                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                      {formatMoney(monthInfo.value)}
                                    </span>
                                    <span> ({monthInfo.sessions} {monthInfo.sessions === 1 ? "sessão" : "sessões"})</span>
                                    <span className="mx-2">•</span>
                                    <span>{g.confirmed}/{total} sessões pagas</span>
                                  </div>
                                  {g.pending > 0 && (
                                    <Button
                                      onClick={() => setConfirmMonthTarget({ sub: g.sub, monthYM: g.monthYM })}
                                      size="sm"
                                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-body rounded-lg text-[10px] sm:text-xs h-8 px-3"
                                    >
                                      <CheckCircle size={12} className="mr-1" />
                                      Confirmar pagamento
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </motion.div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {avulsoGrouped.length > 0 && (
                    <div>
                      <h2 className="flex items-center gap-2 font-display text-sm sm:text-base tracking-wide text-foreground mb-2 sm:mb-3">
                        <CalendarOnly size={14} className="text-primary" />
                        Agendamentos avulsos
                      </h2>
                      <div className="space-y-5">
                        {avulsoGrouped.map(({ date, bookings: dayBookings }) => (
                          <div key={date}>
                            <div className="flex items-center justify-between mb-2 sm:mb-3 sticky top-0 bg-background/95 backdrop-blur-sm py-1.5 z-10">
                              <h3 className="font-display text-xs sm:text-sm tracking-wide text-foreground/80 capitalize">
                                {formatDateHeader(date)}
                              </h3>
                              <span className="text-[10px] sm:text-xs font-body text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
                                {dayBookings.length}{" "}
                                {dayBookings.length === 1 ? "agendamento" : "agendamentos"}
                              </span>
                            </div>
                            <div className="space-y-2">
                              {dayBookings.map((booking, i) => {
                                const cfg = statusConfig[booking.status];
                                const StatusIcon = cfg.icon;
                                return (
                                  <motion.div
                                    key={booking.id}
                                    className="glass-card rounded-xl p-3 sm:p-4"
                                    initial={{ opacity: 0, y: 10 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: Math.min(i * 0.02, 0.3) }}
                                  >
                                    <div className="flex flex-col gap-2.5">
                                      <div className="flex items-start justify-between gap-2 flex-wrap">
                                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                                          <span className="font-body font-semibold text-sm sm:text-base text-primary tabular-nums">
                                            {formatBookingTime(booking.time)}
                                          </span>
                                          <span className="text-foreground/60">•</span>
                                          <span className="font-body text-sm sm:text-base text-foreground">
                                            {booking.courtName}
                                          </span>
                                          {booking.sport && (
                                            <span className="text-[10px] sm:text-xs font-body text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
                                              {booking.sport}
                                            </span>
                                          )}
                                        </div>
                                        <span className={cn(
                                          "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] sm:text-xs font-body font-medium",
                                          cfg.color
                                        )}>
                                          <StatusIcon size={10} />
                                          {cfg.label}
                                        </span>
                                      </div>
                                      <div className="text-xs sm:text-sm font-body text-muted-foreground">
                                        <span className="text-foreground/80 font-medium">{booking.name}</span>
                                        <span className="mx-2">•</span>
                                        <span>{booking.phone}</span>
                                      </div>
                                      {(booking.status === "pendente" || booking.status === "cancelado") && (
                                        <div className="flex gap-2 flex-wrap pt-1">
                                          {booking.status === "pendente" && (
                                            <>
                                              <Button
                                                onClick={() => handleStatus(booking.id, "confirmado")}
                                                className="bg-emerald-600 text-white hover:bg-emerald-700 font-body rounded-lg text-[10px] sm:text-xs h-8 px-3"
                                                size="sm"
                                              >
                                                <CheckCircle size={12} className="mr-1" /> Confirmar
                                              </Button>
                                              <Button
                                                onClick={() => handleStatus(booking.id, "cancelado")}
                                                variant="outline"
                                                size="sm"
                                                className="text-destructive border-destructive/30 hover:bg-destructive/10 font-body rounded-lg text-[10px] sm:text-xs h-8 px-3"
                                              >
                                                <XCircle size={12} className="mr-1" /> Cancelar
                                              </Button>
                                            </>
                                          )}
                                          {booking.status === "cancelado" && (
                                            <Button
                                              onClick={() => handleDelete(booking.id)}
                                              variant="ghost"
                                              size="sm"
                                              className="text-muted-foreground hover:text-destructive font-body rounded-lg text-[10px] sm:text-xs h-8 px-3"
                                            >
                                              <Trash2 size={12} className="mr-1" /> Excluir
                                            </Button>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </motion.div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* =================== TAB: CAIXA =================== */}
          {tab === "caixa" && !loading && (
            <div className="space-y-4 sm:space-y-6">
              {/* Date navigator */}
              <div className="flex items-center justify-center gap-2 sm:gap-3">
                <button
                  onClick={prevDate}
                  className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-all btn-animate"
                >
                  <ChevronLeft size={16} />
                </button>
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg sm:rounded-xl bg-card border border-border hover:border-primary/50 transition-colors min-w-0 justify-center"
                    >
                      <CalendarIcon size={14} className="text-primary shrink-0" />
                      <span className="font-body text-xs sm:text-sm font-medium text-foreground whitespace-nowrap">
                        {format(dateObj, "dd 'de' MMM, yyyy", { locale: ptBR })}
                      </span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="center">
                    <CalendarUI
                      mode="single"
                      selected={dateObj}
                      onSelect={(d) => { if (d) setSelectedDate(format(d, "yyyy-MM-dd")); }}
                      locale={ptBR}
                      className="pointer-events-auto"
                    />
                  </PopoverContent>
                </Popover>
                <button
                  onClick={nextDate}
                  className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-all btn-animate"
                >
                  <ChevronRight size={16} />
                </button>
              </div>

              {/* Month navigator (Caixa) */}
              <div className="flex items-center justify-center gap-2 sm:gap-3">
                <button
                  onClick={prevMonth}
                  className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-all btn-animate"
                >
                  <ChevronLeft size={16} />
                </button>
                <div className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg sm:rounded-xl bg-primary/10 border border-primary/30 min-w-0 justify-center">
                  <CalendarIcon size={14} className="text-primary shrink-0" />
                  <span className="font-body text-xs sm:text-sm font-semibold text-foreground whitespace-nowrap capitalize">
                    {format(monthObj, "MMMM 'de' yyyy", { locale: ptBR })}
                  </span>
                </div>
                <button
                  onClick={nextMonth}
                  className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-all btn-animate"
                >
                  <ChevronRight size={16} />
                </button>
              </div>

              {/* ─── GERAL ─── */}
              <div>
                <h3 className="font-display text-lg sm:text-xl mb-3 flex items-center gap-2">
                  <DollarSign size={18} className="text-foreground/70" /> Geral
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1">Hoje</p>
                    <p className="text-2xl sm:text-3xl font-display text-emerald-500">
                      R$ {revenueToday.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {confirmedBookings.filter((b) => b.date === today).length} agendamento(s)
                    </p>
                  </div>
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1">
                      {selectedDate === today ? "Hoje" : format(dateObj, "dd/MM/yyyy")}
                    </p>
                    <p className="text-2xl sm:text-3xl font-display text-primary">
                      R$ {revenueSelectedDate.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {confirmedBookings.filter((b) => b.date === selectedDate).length} agendamento(s)
                    </p>
                  </div>
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1 capitalize">
                      {format(monthObj, "MMMM 'de' yyyy", { locale: ptBR })}
                    </p>
                    <p className="text-2xl sm:text-3xl font-display text-foreground">
                      R$ {revenueMonthGeneral.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {monthGeneralBookings.length} agendamento(s)
                    </p>
                  </div>
                </div>
              </div>

              {/* ─── QUADRAS ─── */}
              <div>
                <h3 className="font-display text-lg sm:text-xl mb-3 flex items-center gap-2">
                  <LayoutGrid size={18} className="text-primary" /> Quadras de Areia
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1">Hoje</p>
                    <p className="text-2xl sm:text-3xl font-display text-emerald-500">
                      R$ {revenueCourtsToday.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {courtsOnly.filter((b) => b.date === today).length} agendamento(s)
                    </p>
                  </div>
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1">
                      {selectedDate === today ? "Hoje" : format(dateObj, "dd/MM/yyyy")}
                    </p>
                    <p className="text-2xl sm:text-3xl font-display text-primary">
                      R$ {revenueCourtsSelected.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {courtsOnly.filter((b) => b.date === selectedDate).length} agendamento(s)
                    </p>
                  </div>
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1 capitalize">
                      {format(monthObj, "MMMM 'de' yyyy", { locale: ptBR })}
                    </p>
                    <p className="text-2xl sm:text-3xl font-display text-foreground">
                      R$ {revenueMonthCourts.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {monthCourtsBookings.length} agendamento(s)
                    </p>
                  </div>
                </div>

                {/* Faturamento por quadra na data selecionada */}
                <p className="text-xs font-body text-muted-foreground mb-2">
                  Por quadra em {format(dateObj, "dd/MM/yyyy")}
                </p>
                <div className="space-y-2">
                  {revenueByCourtSelected.map((court) => (
                    <div
                      key={court.courtId}
                      className="glass-card rounded-xl p-3 sm:p-4 flex items-center justify-between"
                    >
                      <div>
                        <p className="font-body font-semibold text-sm text-foreground">{court.courtName}</p>
                        <p className="text-[10px] sm:text-xs font-body text-muted-foreground">
                          {court.count} agendamento(s) confirmado(s)
                        </p>
                      </div>
                      <p className={cn(
                        "font-display text-lg sm:text-xl",
                        court.revenue > 0 ? "text-emerald-500" : "text-muted-foreground/40"
                      )}>
                        R$ {court.revenue.toFixed(2).replace(".", ",")}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* ─── CAMPO SOCIETY ─── */}
              <div>
                <h3 className="font-display text-lg sm:text-xl mb-3 flex items-center gap-2">
                  <Users size={18} className="text-palm" /> Campo Society
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1">Hoje</p>
                    <p className="text-2xl sm:text-3xl font-display text-emerald-500">
                      R$ {revenueSocietyToday.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {societyOnly.filter((b) => b.date === today).length} agendamento(s)
                    </p>
                  </div>
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1">
                      {selectedDate === today ? "Hoje" : format(dateObj, "dd/MM/yyyy")}
                    </p>
                    <p className="text-2xl sm:text-3xl font-display text-primary">
                      R$ {revenueSocietySelected.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {societyOnly.filter((b) => b.date === selectedDate).length} agendamento(s)
                    </p>
                  </div>
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1 capitalize">
                      {format(monthObj, "MMMM 'de' yyyy", { locale: ptBR })}
                    </p>
                    <p className="text-2xl sm:text-3xl font-display text-foreground">
                      R$ {revenueMonthSociety.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {monthSocietyBookings.length} agendamento(s)
                    </p>
                  </div>
                </div>
              </div>

              {/* ─── QUADRA DE TÊNIS ─── */}
              <div>
                <h3 className="font-display text-lg sm:text-xl mb-3 flex items-center gap-2">
                  <CircleDot size={18} className="text-amber-500" /> Quadra de Tênis
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1">Hoje</p>
                    <p className="text-2xl sm:text-3xl font-display text-emerald-500">
                      R$ {revenueTenisToday.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {tenisOnly.filter((b) => b.date === today).length} agendamento(s)
                    </p>
                  </div>
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1">
                      {selectedDate === today ? "Hoje" : format(dateObj, "dd/MM/yyyy")}
                    </p>
                    <p className="text-2xl sm:text-3xl font-display text-primary">
                      R$ {revenueTenisSelected.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {tenisOnly.filter((b) => b.date === selectedDate).length} agendamento(s)
                    </p>
                  </div>
                  <div className="glass-card rounded-xl p-4 sm:p-5 text-center">
                    <p className="text-xs font-body text-muted-foreground mb-1 capitalize">
                      {format(monthObj, "MMMM 'de' yyyy", { locale: ptBR })}
                    </p>
                    <p className="text-2xl sm:text-3xl font-display text-foreground">
                      R$ {revenueMonthTenis.toFixed(2).replace(".", ",")}
                    </p>
                    <p className="text-[10px] font-body text-muted-foreground mt-1">
                      {monthTenisBookings.length} agendamento(s)
                    </p>
                  </div>
                </div>

                {/* Horas do mês por faixa de preço */}
                <div className="glass-card rounded-xl p-3 sm:p-4 flex items-center justify-around gap-3 text-xs sm:text-sm font-body">
                  <div className="flex items-center gap-1.5">
                    <Sun size={14} className="text-amber-500" />
                    <span className="text-muted-foreground">Até 18h:</span>
                    <span className="font-semibold text-foreground">{formatHours(tenisMonthHours.day)}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Moon size={14} className="text-indigo-400" />
                    <span className="text-muted-foreground">18h em diante:</span>
                    <span className="font-semibold text-foreground">{formatHours(tenisMonthHours.night)}</span>
                  </div>
                </div>

                {/* Reservas de tênis na data selecionada */}
                {tenisOnly.filter((b) => b.date === selectedDate).length > 0 && (
                  <div className="space-y-2 mt-3">
                    <p className="text-xs font-body text-muted-foreground">
                      Reservas em {format(dateObj, "dd/MM/yyyy")}
                    </p>
                    {tenisOnly
                      .filter((b) => b.date === selectedDate)
                      .sort((a, b) => a.time.localeCompare(b.time))
                      .map((booking) => {
                        const times = booking.time.split(", ").filter(Boolean).sort();
                        const range = times.length
                          ? `${times[0]} - ${formatSlotRange(times[times.length - 1]).split(" - ")[1]}`
                          : booking.time;
                        return (
                          <div
                            key={booking.id}
                            className="glass-card rounded-xl p-3 sm:p-4 flex items-center justify-between"
                          >
                            <div className="text-sm font-body min-w-0">
                              <p className="font-medium text-foreground">{range}</p>
                              <p className="text-xs text-muted-foreground truncate">
                                {booking.name} • {booking.phone}
                                {booking.monthlySubscriberId ? " • Mensalista" : ""}
                              </p>
                            </div>
                            <p className="font-display text-base sm:text-lg text-emerald-500 shrink-0 ml-3">
                              R$ {getBookingRevenue(booking).toFixed(2).replace(".", ",")}
                            </p>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>

              {/* Detalhes da data selecionada */}
              {confirmedBookings.filter((b) => b.date === selectedDate).length > 0 ? (
                <div>
                  <h3 className="font-display text-lg sm:text-xl mb-3">
                    Detalhes — {format(dateObj, "dd/MM/yyyy")}
                  </h3>
                  <div className="space-y-2">
                    {confirmedBookings
                      .filter((b) => b.date === selectedDate)
                      .sort((a, b) => a.time.localeCompare(b.time))
                      .map((booking) => (
                        <div
                          key={booking.id}
                          className="glass-card rounded-xl p-3 sm:p-4 flex items-center justify-between"
                        >
                          <div className="text-sm font-body min-w-0">
                            <p className="font-medium text-foreground">{booking.courtName} — {booking.time}</p>
                            <p className="text-xs text-muted-foreground">{booking.name} • {booking.phone}</p>
                          </div>
                          <p className="font-display text-base sm:text-lg text-emerald-500 shrink-0 ml-3">
                            R$ {getBookingRevenue(booking).toFixed(2).replace(".", ",")}
                          </p>
                        </div>
                      ))}
                  </div>
                </div>
              ) : (
                <div className="text-center py-12 text-muted-foreground font-body">
                  <p className="text-base sm:text-lg">Nenhum agendamento confirmado</p>
                  <p className="text-xs sm:text-sm mt-1">Nenhuma receita para esta data</p>
                </div>
              )}

              {/* ─── HISTÓRICO MENSAL ─── */}
              {monthlyHistory.length > 0 && (
                <div>
                  <h3 className="font-display text-lg sm:text-xl mb-3 flex items-center gap-2">
                    <CalendarIcon size={18} className="text-foreground/70" /> Histórico Mensal
                  </h3>
                  <div className="space-y-2">
                    {monthlyHistory.map((m) => {
                      const [yStr, mStr] = m.ym.split("-");
                      const mLabel = format(
                        new Date(parseInt(yStr, 10), parseInt(mStr, 10) - 1, 1),
                        "MMMM 'de' yyyy",
                        { locale: ptBR }
                      );
                      const isCurrent = m.ym === selectedMonth;
                      return (
                        <button
                          key={m.ym}
                          type="button"
                          onClick={() => setSelectedMonth(m.ym)}
                          className={cn(
                            "w-full text-left glass-card rounded-xl p-3 sm:p-4 transition-all",
                            isCurrent
                              ? "border-2 border-primary/60 shadow-sm"
                              : "hover:border-primary/30"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="min-w-0">
                              <p className="font-body font-semibold text-sm sm:text-base text-foreground capitalize">
                                {mLabel}
                              </p>
                              <p className="text-[10px] sm:text-xs font-body text-muted-foreground mt-0.5">
                                {m.count} agendamento(s) confirmado(s)
                              </p>
                            </div>
                            <p className="font-display text-lg sm:text-xl text-emerald-500 shrink-0">
                              R$ {m.total.toFixed(2).replace(".", ",")}
                            </p>
                          </div>
                          <div className="flex items-center flex-wrap gap-x-3 gap-y-1 sm:gap-x-4 mt-2 pt-2 border-t border-border/40 text-[11px] sm:text-xs font-body">
                            <div className="flex items-center gap-1.5">
                              <LayoutGrid size={12} className="text-primary" />
                              <span className="text-muted-foreground">Quadras:</span>
                              <span className="font-medium text-foreground">
                                R$ {m.courts.toFixed(2).replace(".", ",")}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Users size={12} className="text-palm" />
                              <span className="text-muted-foreground">Society:</span>
                              <span className="font-medium text-foreground">
                                R$ {m.society.toFixed(2).replace(".", ",")}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <CircleDot size={12} className="text-amber-500" />
                              <span className="text-muted-foreground">Tênis:</span>
                              <span className="font-medium text-foreground">
                                R$ {m.tenis.toFixed(2).replace(".", ",")}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* =================== TAB: MENSALISTAS =================== */}
          {tab === "mensalistas" && !loading && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-body text-muted-foreground">
                  {subscribers.length} mensalista(s) cadastrado(s)
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowMonthly(true)}
                  className="font-body gap-1.5 rounded-xl text-xs"
                >
                  <UserPlus size={14} /> Novo
                </Button>
              </div>

              {subscribersLoading ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-6 h-6 animate-spin text-primary" />
                </div>
              ) : subscribers.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground font-body">
                  <Users size={40} className="mx-auto mb-3 opacity-40" />
                  <p className="text-base sm:text-lg">Nenhum mensalista cadastrado</p>
                  <p className="text-xs sm:text-sm mt-1">Clique em "Novo" para cadastrar</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {subscribers.map((sub) => {
                    const subBookings = bookings.filter(
                      (b) => b.monthlySubscriberId === sub.id && b.status !== "cancelado"
                    );
                    const linkedCount = subBookings.length;
                    const perSession = subscriberSessionPrice(sub);

                    const monthCounts = new Map<string, { confirmed: number; pending: number }>();
                    subBookings.forEach((b) => {
                      const ym = b.date.slice(0, 7);
                      if (!monthCounts.has(ym)) monthCounts.set(ym, { confirmed: 0, pending: 0 });
                      const entry = monthCounts.get(ym)!;
                      if (b.status === "confirmado") entry.confirmed++;
                      else if (b.status === "pendente") entry.pending++;
                    });
                    const monthsList = Array.from(monthCounts.entries()).sort(
                      ([a], [b]) => a.localeCompare(b)
                    );
                    const isExpanded = expandedSubs.has(sub.id);
                    const totalPending = Array.from(monthCounts.values()).reduce(
                      (sum, c) => sum + c.pending,
                      0
                    );
                    return (
                      <motion.div
                        key={sub.id}
                        className="glass-card rounded-xl p-4"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="font-display text-base sm:text-lg text-foreground">
                                {sub.name}
                              </h3>
                              {sub.active ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-body font-medium text-emerald-700 bg-emerald-100 dark:text-emerald-400 dark:bg-emerald-900/30">
                                  <Repeat size={10} /> Renovando
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-body font-medium text-amber-700 bg-amber-100 dark:text-amber-400 dark:bg-amber-900/30">
                                  Encerra no fim do mês
                                </span>
                              )}
                              {totalPending > 0 && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-body font-medium text-amber-700 bg-amber-100 dark:text-amber-400 dark:bg-amber-900/30">
                                  <Clock size={10} /> {totalPending} pend.
                                </span>
                              )}
                            </div>
                            <p className="text-xs font-body text-muted-foreground mt-0.5">
                              {sub.phone}
                            </p>
                          </div>
                          <button
                            onClick={() =>
                              setExpandedSubs((prev) => {
                                const next = new Set(prev);
                                if (next.has(sub.id)) next.delete(sub.id);
                                else next.add(sub.id);
                                return next;
                              })
                            }
                            aria-label={isExpanded ? "Minimizar" : "Expandir"}
                            aria-expanded={isExpanded}
                            className={cn(
                              "shrink-0 p-2 rounded-lg transition-all",
                              isExpanded
                                ? "bg-primary/10 text-primary"
                                : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
                            )}
                          >
                            {isExpanded ? <X size={18} /> : <Menu size={18} />}
                          </button>
                        </div>

                        {isExpanded && (
                          <>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-body text-muted-foreground mt-3">
                              <div>
                                <span className="text-foreground/70 font-medium">Quadra: </span>
                                {sub.courtName}
                                {sub.sport && ` • ${sub.sport}`}
                              </div>
                              <div>
                                <span className="text-foreground/70 font-medium">Mês: </span>
                                {sub.month}
                              </div>
                              <div>
                                <span className="text-foreground/70 font-medium">Dias: </span>
                                {sub.weekdays.map((d) => weekdayLabels[d]).join(", ")}
                              </div>
                              <div>
                                <span className="text-foreground/70 font-medium">Horários: </span>
                                {sub.times.length > 0 && `${sub.times[0]} às ${formatSlotRange(sub.times[sub.times.length - 1]).split(" - ")[1]}`}
                              </div>
                              <div>
                                <span className="text-foreground/70 font-medium">Valor (mês de 4 semanas): </span>
                                <span className="text-emerald-500 font-semibold">
                                  {formatMoney(sub.price)}
                                </span>
                              </div>
                              <div className="sm:col-span-2">
                                <span className="text-foreground/70 font-medium">Agendamentos ativos: </span>
                                <span className="text-emerald-500 font-semibold">{linkedCount}</span>
                                {sub.price > 0 && perSession > 0 && (
                                  <span className="text-muted-foreground ml-2">
                                    (R$ {perSession.toFixed(2).replace(".", ",")} por sessão)
                                  </span>
                                )}
                              </div>
                            </div>

                            {monthsList.length > 0 && (
                              <div className="mt-3 pt-3 border-t border-border/40">
                                <p className="text-xs font-body font-semibold text-foreground/80 mb-2">
                                  Pagamentos por mês — {sub.courtName}
                                </p>
                                <div className="space-y-1.5">
                                  {monthsList.map(([ym, counts]) => {
                                    const [yStr, mStr] = ym.split("-");
                                    const monthLabel = format(
                                      new Date(parseInt(yStr, 10), parseInt(mStr, 10) - 1, 1),
                                      "MMMM 'de' yyyy",
                                      { locale: ptBR }
                                    );
                                    const total = counts.confirmed + counts.pending;
                                    const allPaid = counts.pending === 0 && counts.confirmed > 0;
                                    const monthValue = subscriberValueForSessions(sub, total);
                                    return (
                                      <div
                                        key={ym}
                                        className="flex items-center justify-between gap-2 text-xs font-body p-2 rounded-lg bg-muted/40"
                                      >
                                        <div className="flex-1 min-w-0">
                                          <span className="font-medium text-foreground capitalize">
                                            {monthLabel}
                                          </span>
                                          <span className="text-muted-foreground ml-2">
                                            {counts.confirmed}/{total}{" "}
                                            {allPaid ? "confirmado" : "pendente"}
                                            {total !== 1 ? "s" : ""}
                                          </span>
                                          {monthValue > 0 && (
                                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold ml-2">
                                              {formatMoney(monthValue)}
                                            </span>
                                          )}
                                        </div>
                                        {allPaid ? (
                                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 px-2 py-1 rounded-md text-[10px] bg-emerald-100 dark:bg-emerald-900/30">
                                            <CheckCircle size={12} /> Pago
                                          </span>
                                        ) : counts.pending > 0 ? (
                                          <Button
                                            onClick={() => setConfirmMonthTarget({ sub, monthYM: ym })}
                                            size="sm"
                                            className="h-7 px-2.5 text-[10px] bg-emerald-600 hover:bg-emerald-700 text-white rounded-md"
                                          >
                                            Confirmar pagamento ({counts.pending})
                                          </Button>
                                        ) : null}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            <div className="mt-3 pt-3 border-t border-border/40 flex justify-end">
                              <Button
                                onClick={() => setCancelTarget(sub)}
                                variant="outline"
                                size="sm"
                                className="text-destructive border-destructive/30 hover:bg-destructive/10 font-body rounded-lg h-8 px-2.5 text-xs gap-1"
                              >
                                <XCircle size={12} /> Encerrar
                              </Button>
                            </div>
                          </>
                        )}
                      </motion.div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </motion.div>
      </div>

      {/* Modal de agendamento manual */}
      {manualBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm px-4">
          <motion.div
            className="w-full max-w-sm bg-card border border-border rounded-2xl p-5 sm:p-6 shadow-xl"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg sm:text-xl">Novo Agendamento</h3>
              <button onClick={() => setManualBooking(null)} className="text-muted-foreground hover:text-foreground">
                <X size={20} />
              </button>
            </div>

            <div className="space-y-2 text-sm font-body text-muted-foreground mb-4">
              <p><span className="font-display text-base text-foreground">{manualBooking.courtName}</span></p>
              <p>{format(new Date(selectedDate + "T12:00:00"), "dd 'de' MMM, yyyy", { locale: ptBR })}</p>
              <p>
                <span className="text-foreground/70">
                  {manualBooking.times.length} horário(s) ({(manualBooking.times.length * 30 / 60).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}h):
                </span>{" "}
                <span className="font-medium text-foreground">{manualBooking.times.join(", ")}</span>
              </p>
            </div>

            <div className="space-y-3">
              {sportsForCourt(manualBooking.courtId).length > 1 && (
                <div>
                  <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">Esporte</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {sportsForCourt(manualBooking.courtId).map((sport) => (
                      <button
                        key={sport}
                        onClick={() => setManualSport(sport)}
                        className={cn(
                          "py-2 rounded-lg text-xs font-body font-medium transition-all",
                          manualSport === sport
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground hover:bg-muted/80"
                        )}
                      >
                        {sport}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">Nome</label>
                <Input
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Nome do cliente"
                  className="h-10 font-body rounded-xl text-sm"
                  autoFocus
                />
              </div>
              <div>
                <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">Telefone</label>
                <Input
                  value={manualPhone}
                  onChange={(e) => setManualPhone(formatPhone(e.target.value))}
                  placeholder="(83) 99999-9999"
                  className="h-10 font-body rounded-xl text-sm"
                  type="tel"
                  maxLength={15}
                />
              </div>
              <div>
                <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">
                  Valor (R$) <span className="font-normal text-muted-foreground">— opcional</span>
                </label>
                <Input
                  value={manualPrice}
                  onChange={(e) => setManualPrice(e.target.value.replace(/[^\d.,]/g, ""))}
                  placeholder="Ex.: 90,00"
                  className="h-10 font-body rounded-xl text-sm"
                  inputMode="decimal"
                />
                <p className="text-[10px] font-body text-muted-foreground mt-1">
                  Se deixar em branco, o sistema usa o valor padrão da quadra.
                </p>
              </div>
              <div className="flex gap-2 pt-1">
                <Button
                  variant="outline"
                  onClick={() => setManualBooking(null)}
                  className="flex-1 h-10 font-body rounded-xl text-sm"
                >
                  Cancelar
                </Button>
                <Button
                  onClick={handleManualBooking}
                  disabled={manualSubmitting || !manualName.trim() || !manualPhone.trim()}
                  className="flex-1 h-10 font-body font-semibold bg-primary text-primary-foreground hover:bg-primary/90 rounded-xl text-sm"
                >
                  {manualSubmitting ? <Loader2 size={16} className="animate-spin" /> : "Confirmar"}
                </Button>
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {/* Modal de agendamento mensalista */}
      {showMonthly && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm px-4 overflow-y-auto py-8">
          <motion.div
            className="w-full max-w-md bg-card border border-border rounded-2xl p-5 sm:p-6 shadow-xl my-auto"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg sm:text-xl">Novo Mensalista</h3>
              <button onClick={() => setShowMonthly(false)} className="text-muted-foreground hover:text-foreground">
                <X size={20} />
              </button>
            </div>

            <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
              {/* Mês */}
              <div>
                <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">Mês</label>
                <Input
                  type="month"
                  value={monthlyMonth}
                  onChange={(e) => setMonthlyMonth(e.target.value)}
                  className="h-10 font-body rounded-xl text-sm"
                />
              </div>

              {/* Quadra */}
              <div>
                <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">Quadra</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {courtIds.map((cId) => (
                    <button
                      key={cId}
                      onClick={() => {
                        setMonthlyCourtId(cId);
                        const allowed = sportsForCourt(cId);
                        setMonthlySport(cId !== "society" && allowed.length === 1 ? allowed[0] : null);
                      }}
                      className={cn(
                        "py-2 rounded-lg text-xs font-body font-medium transition-all",
                        monthlyCourtId === cId
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground hover:bg-muted/80"
                      )}
                    >
                      {courtNames[cId]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Esporte (só para quadras, não society) */}
              {monthlyCourtId && sportsForCourt(monthlyCourtId).length > 1 && (
                <div>
                  <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">Esporte</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {sportsForCourt(monthlyCourtId).map((sport) => (
                      <button
                        key={sport}
                        onClick={() => setMonthlySport(sport)}
                        className={cn(
                          "py-2 rounded-lg text-xs font-body font-medium transition-all",
                          monthlySport === sport
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground hover:bg-muted/80"
                        )}
                      >
                        {sport}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Dias da semana */}
              <div>
                <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">Dias da semana</label>
                <div className="grid grid-cols-7 gap-1">
                  {weekdayLabels.map((label, i) => (
                    <button
                      key={i}
                      onClick={() => toggleMonthlyWeekday(i)}
                      className={cn(
                        "py-2 rounded-lg text-[10px] sm:text-xs font-body font-medium transition-all",
                        monthlyWeekdays.includes(i)
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground hover:bg-muted/80"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Horários */}
              <div>
                <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">
                  Horários <span className="text-muted-foreground font-normal">(mín. 2 = 1h)</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {timeSlots.map((t) => (
                    <button
                      key={t}
                      onClick={() => toggleMonthlyTime(t)}
                      className={cn(
                        "py-2 px-1 rounded-lg text-[10px] sm:text-xs font-body font-medium transition-all whitespace-nowrap",
                        monthlyTimes.includes(t)
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground hover:bg-muted/80"
                      )}
                    >
                      {formatSlotRange(t)}
                    </button>
                  ))}
                </div>
                {monthlyTimes.length > 0 && monthlyTimes.length < 2 && (
                  <p className="text-[10px] text-amber-500 font-body mt-1">Selecione pelo menos 2 horários</p>
                )}
              </div>

              {/* Nome */}
              <div>
                <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">Nome</label>
                <Input
                  value={monthlyName}
                  onChange={(e) => setMonthlyName(e.target.value)}
                  placeholder="Nome do mensalista"
                  className="h-10 font-body rounded-xl text-sm"
                />
              </div>

              {/* Telefone */}
              <div>
                <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">Telefone</label>
                <Input
                  value={monthlyPhone}
                  onChange={(e) => setMonthlyPhone(formatPhone(e.target.value))}
                  placeholder="(83) 99999-9999"
                  className="h-10 font-body rounded-xl text-sm"
                  type="tel"
                  maxLength={15}
                />
              </div>

              {/* Valor mensal */}
              <div>
                <label className="font-body font-semibold text-xs mb-1.5 block text-foreground">
                  Valor do mês de 4 semanas (R$)
                </label>
                <Input
                  value={monthlyPrice}
                  onChange={(e) => setMonthlyPrice(e.target.value.replace(/[^\d,.]/g, ""))}
                  placeholder="320,00"
                  className="h-10 font-body rounded-xl text-sm"
                  inputMode="decimal"
                />
                <p className="text-[10px] text-muted-foreground font-body mt-1">
                  Valor combinado para 4 semanas. Mês em que o dia cai 5 vezes cobra a sessão a mais na mesma proporção.
                </p>
              </div>

              {/* Resumo */}
              {monthlyCourtId && monthlyWeekdays.length > 0 && monthlyTimes.length >= 2 && monthlyName && (
                <div className="bg-primary/5 border border-primary/20 rounded-xl p-3 text-xs font-body space-y-1">
                  <p className="font-semibold text-foreground">Resumo:</p>
                  <p className="text-muted-foreground">
                    {courtNames[monthlyCourtId]} — {monthlyWeekdays.map(d => weekdayLabels[d]).join(", ")}
                  </p>
                  <p className="text-muted-foreground">
                    Horários: {monthlyTimes.join(", ")}
                  </p>
                  <p className="text-muted-foreground">
                    Cliente: {monthlyName}
                  </p>
                  {(() => {
                    const draft = {
                      price: parseFloat(monthlyPrice.replace(",", ".")) || 0,
                      weekdays: monthlyWeekdays,
                    };
                    const perSession = subscriberSessionPrice(draft);
                    if (perSession <= 0) return null;
                    const sessions = countWeekdaysInMonth(monthlyMonth, monthlyWeekdays);
                    return (
                      <>
                        <p className="text-muted-foreground">
                          Valor por sessão: {formatMoney(perSession)}
                        </p>
                        <p className="text-foreground font-medium">
                          {monthlyMonth.slice(5, 7)}/{monthlyMonth.slice(0, 4)}: {sessions} sessões = {formatMoney(subscriberValueForSessions(draft, sessions))}
                        </p>
                      </>
                    );
                  })()}
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <Button
                  variant="outline"
                  onClick={() => setShowMonthly(false)}
                  className="flex-1 h-10 font-body rounded-xl text-sm"
                >
                  Cancelar
                </Button>
                <Button
                  onClick={handleMonthlyBooking}
                  disabled={monthlySubmitting || !monthlyCourtId || !monthlyName.trim() || !monthlyPhone.trim() || monthlyWeekdays.length === 0 || monthlyTimes.length < 2}
                  className="flex-1 h-10 font-body font-semibold bg-primary text-primary-foreground hover:bg-primary/90 rounded-xl text-sm"
                >
                  {monthlySubmitting ? <Loader2 size={16} className="animate-spin" /> : "Criar Agendamentos"}
                </Button>
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {/* Modal de confirmação de pagamento mensal */}
      {confirmMonthTarget && (() => {
        const { sub, monthYM } = confirmMonthTarget;
        const monthBookings = bookings
          .filter(
            (b) =>
              b.monthlySubscriberId === sub.id &&
              b.date.slice(0, 7) === monthYM &&
              b.status !== "cancelado"
          )
          .sort((a, b) => a.date.localeCompare(b.date));
        const pendingBookings = monthBookings.filter((b) => b.status === "pendente");
        const [yStr, mStr] = monthYM.split("-");
        const monthLabel = format(
          new Date(parseInt(yStr, 10), parseInt(mStr, 10) - 1, 1),
          "MMMM 'de' yyyy",
          { locale: ptBR }
        );
        const formatBookingDate = (dateStr: string) => {
          const [y, m, d] = dateStr.split("-").map(Number);
          const dt = new Date(y, m - 1, d);
          return format(dt, "EEE dd/MM", { locale: ptBR });
        };
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm px-4 py-6">
            <motion.div
              className="w-full max-w-md bg-card border border-border rounded-2xl p-5 sm:p-6 shadow-xl my-auto max-h-[90vh] flex flex-col"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
            >
              <div className="flex items-center justify-between mb-3 shrink-0">
                <h3 className="font-display text-lg sm:text-xl">Confirmar pagamento</h3>
                <button
                  onClick={() => !confirmMonthLoading && setConfirmMonthTarget(null)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="space-y-1 text-sm font-body mb-4 shrink-0">
                <p className="font-medium text-foreground">{sub.name}</p>
                <p className="text-muted-foreground text-xs capitalize">
                  {monthLabel} • {sub.courtName}
                  {sub.sport && ` • ${sub.sport}`}
                </p>
                <p className="text-xs">
                  <span className="text-muted-foreground">Valor do mês: </span>
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    {formatMoney(subscriberValueForSessions(sub, monthBookings.length))}
                  </span>
                  <span className="text-muted-foreground">
                    {" "}({monthBookings.length} {monthBookings.length === 1 ? "sessão" : "sessões"} × {formatMoney(subscriberSessionPrice(sub))})
                  </span>
                </p>
              </div>

              <div className="border-t border-border/40 pt-3 mb-3 shrink-0">
                <p className="text-xs font-body font-semibold text-foreground/80 mb-2">
                  {pendingBookings.length} horário(s) a confirmar (de {monthBookings.length} no mês):
                </p>
              </div>

              <div className="flex-1 overflow-y-auto space-y-1.5 mb-4 pr-1">
                {monthBookings.map((b) => {
                  const willConfirm = b.status === "pendente";
                  return (
                    <div
                      key={b.id}
                      className={cn(
                        "flex items-center justify-between gap-2 text-xs font-body p-2 rounded-lg",
                        willConfirm
                          ? "bg-amber-50 dark:bg-amber-900/20 border border-amber-200/60 dark:border-amber-800/40"
                          : "bg-muted/40"
                      )}
                    >
                      <div className="flex-1 min-w-0">
                        <span className="font-medium text-foreground capitalize">
                          {formatBookingDate(b.date)}
                        </span>
                        <span className="text-muted-foreground ml-2">
                          {formatBookingTime(b.time)}
                        </span>
                      </div>
                      {willConfirm ? (
                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 px-1.5 py-0.5 rounded text-[10px] font-medium">
                          <Clock size={10} /> Pendente
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 px-1.5 py-0.5 rounded text-[10px] font-medium">
                          <CheckCircle size={10} /> Confirmado
                        </span>
                      )}
                    </div>
                  );
                })}
                {monthBookings.length === 0 && (
                  <p className="text-xs text-muted-foreground text-center py-4">
                    Sem agendamentos neste mês.
                  </p>
                )}
              </div>

              <div className="flex gap-2 shrink-0">
                <Button
                  variant="outline"
                  onClick={() => setConfirmMonthTarget(null)}
                  disabled={confirmMonthLoading}
                  className="flex-1 h-10 font-body rounded-xl text-sm"
                >
                  Cancelar
                </Button>
                <Button
                  onClick={handleConfirmSubscriberMonth}
                  disabled={confirmMonthLoading || pendingBookings.length === 0}
                  className="flex-1 h-10 font-body font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm gap-1"
                >
                  {confirmMonthLoading ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <>
                      <CheckCircle size={14} /> Confirmar {pendingBookings.length}
                    </>
                  )}
                </Button>
              </div>
            </motion.div>
          </div>
        );
      })()}

      {/* Modal de cancelamento de mensalista */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm px-4">
          <motion.div
            className="w-full max-w-sm bg-card border border-border rounded-2xl p-5 sm:p-6 shadow-xl"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg sm:text-xl">Encerrar Mensalista</h3>
              <button onClick={() => !cancelLoading && setCancelTarget(null)} className="text-muted-foreground hover:text-foreground">
                <X size={20} />
              </button>
            </div>

            <div className="space-y-1 text-sm font-body mb-5">
              <p className="font-medium text-foreground">{cancelTarget.name}</p>
              <p className="text-muted-foreground text-xs">
                {cancelTarget.courtName} • {cancelTarget.weekdays.map((d) => weekdayLabels[d]).join(", ")}
              </p>
            </div>

            <p className="text-xs font-body text-muted-foreground mb-3">
              Como você quer encerrar?
            </p>

            <div className="space-y-2">
              <button
                onClick={handleCancelEndOfMonth}
                disabled={cancelLoading}
                className="w-full text-left p-3 rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-900/10 hover:bg-amber-100 dark:hover:bg-amber-900/20 transition-all disabled:opacity-50"
              >
                <p className="font-body font-semibold text-sm text-amber-700 dark:text-amber-400">
                  Encerrar no fim do mês
                </p>
                <p className="text-[11px] font-body text-muted-foreground mt-0.5 leading-snug">
                  Mantém os agendamentos deste mês. Não renova mais a partir do próximo mês.
                </p>
              </button>

              <button
                onClick={handleCancelNow}
                disabled={cancelLoading}
                className="w-full text-left p-3 rounded-xl border border-destructive/40 bg-destructive/5 hover:bg-destructive/10 transition-all disabled:opacity-50"
              >
                <p className="font-body font-semibold text-sm text-destructive">
                  Encerrar agora
                </p>
                <p className="text-[11px] font-body text-muted-foreground mt-0.5 leading-snug">
                  Apaga o mensalista e todos os agendamentos (atuais e futuros). Os horários ficam livres.
                </p>
              </button>
            </div>

            <Button
              variant="outline"
              onClick={() => setCancelTarget(null)}
              disabled={cancelLoading}
              className="w-full h-10 font-body rounded-xl text-sm mt-3"
            >
              {cancelLoading ? <Loader2 size={16} className="animate-spin" /> : "Cancelar"}
            </Button>
          </motion.div>
        </div>
      )}

      <Footer />
    </div>
  );
};

export default AdminPage;
