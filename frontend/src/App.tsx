import { useCallback, useEffect, useState } from "react";
import {
  LayoutDashboard,
  Wallet,
  ArrowLeftRight,
  ArrowDownToLine,
  Menu,
  RefreshCw,
  Send,
  CheckCircle2,
  AlertCircle,
  Clock,
Ticket, } from "lucide-react";
import { TicketLinksSection } from "./TicketLinksSection";
import { PublicCheckoutPage } from "./PublicCheckoutPage";
import {
  checkDepositStatus,
  createDeposit,
  createWithdrawal,
  getDeposits,
  getWallet,
  getWalletTransactions,
  getWithdrawals,
  type DepositRecord,
  type WalletInfo,
  type WalletTransaction,
  type WithdrawalRecord,
} from "./services/wallet";

type ActiveTab = "dashboard" | "deposits" | "wallet" | "withdrawals" | "tickets";

function formatCurrency(value: string | number | undefined, currency = "MZN"): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return `0.00 ${currency}`;
  return `${num.toLocaleString("pt-PT", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

function formatDate(iso?: string): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("pt-PT", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusBadge(status: string): { label: string; classes: string } {
  const normalized = (status || "").toLowerCase();
  if (["completed", "paid", "success", "concluído", "concluido"].includes(normalized)) {
    return { label: "Concluído", classes: "bg-green-100 text-green-700" };
  }
  if (["pending", "processing", "pendente"].includes(normalized)) {
    return { label: "Pendente", classes: "bg-yellow-100 text-yellow-800" };
  }
  if (["expired", "expirado"].includes(normalized)) {
    return { label: "Expirado", classes: "bg-orange-100 text-orange-700" };
  }
  if (["failed", "rejected", "cancelled", "falhado"].includes(normalized)) {
    return { label: "Falhado", classes: "bg-red-100 text-red-700" };
  }
  return { label: status || "Desconhecido", classes: "bg-slate-100 text-slate-700" };
}

function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("dashboard");
  const ticketSlug = new URLSearchParams(window.location.search).get("ticket");
  if (ticketSlug) return <PublicCheckoutPage slug={ticketSlug} />;
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [wallet, setWallet] = useState<WalletInfo | null>(null);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRecord[]>([]);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pageError, setPageError] = useState("");

  // Estado do formulário de depósito (Push C2B)
  const [depositAmount, setDepositAmount] = useState("");
  const [depositMethod, setDepositMethod] = useState<"mpesa" | "emola" | "mkesh" | "imali">("mpesa");
  const [depositPhone, setDepositPhone] = useState("");
  const [depositSubmitting, setDepositSubmitting] = useState(false);
  const [checkingRef, setCheckingRef] = useState<string | null>(null);
  const [depositFeedback, setDepositFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Estado do formulário de levantamento
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"mpesa" | "emola" | "mkesh" | "imali">("mpesa");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitFeedback, setSubmitFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setPageError("");

    try {
      const [walletRes, txRes, wdRes, depRes] = await Promise.all([
        getWallet(),
        getWalletTransactions(),
        getWithdrawals(),
        getDeposits(),
      ]);

      if (walletRes?.wallet) {
        setWallet(walletRes.wallet);
      }
      setTransactions(Array.isArray(txRes?.transactions) ? txRes.transactions : []);
      setWithdrawals(Array.isArray(wdRes?.withdrawals) ? wdRes.withdrawals : []);
      setDeposits(Array.isArray(depRes?.deposits) ? depRes.deposits : []);
    } catch (err: any) {
      setPageError(
        err.response?.data?.message ||
          err.message ||
          "Não foi possível carregar os dados reais da conta."
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  async function handleDepositSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setDepositFeedback(null);

    const parsedAmount = Number(depositAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 10) {
      setDepositFeedback({
        type: "error",
        text: "O valor mínimo de depósito é 10 MT.",
      });
      return;
    }

    const cleanPhone = depositPhone.trim();
    if (!/^(\+258)?[0-9]{9}$/.test(cleanPhone)) {
      setDepositFeedback({
        type: "error",
        text: "Introduza um número de telefone ou conta iMali válido (9 dígitos, ex.: 841234567).",
      });
      return;
    }

    setDepositSubmitting(true);

    try {
      const res = await createDeposit({
        amount: parsedAmount,
        payment_method: depositMethod,
        client_account_number: cleanPhone,
      });

      setDepositFeedback({
        type: "success",
        text: res.message || "Pedido enviado! Confirme o pagamento no seu telemóvel com o PIN.",
      });
      setDepositAmount("");
      setDepositPhone("");
      await loadData(true);
    } catch (err: any) {
      setDepositFeedback({
        type: "error",
        text:
          err.response?.data?.message ||
          err.message ||
          "Não foi possível iniciar o depósito.",
      });
    } finally {
      setDepositSubmitting(false);
    }
  }

  async function handleCheckDepositStatus(reference: string) {
    setCheckingRef(reference);
    setDepositFeedback(null);

    try {
      const res = await checkDepositStatus(reference);
      const updatedStatus = res.deposit?.status || "pending";

      if (updatedStatus === "completed") {
        setDepositFeedback({
          type: "success",
          text: `Depósito ${reference} confirmado! O saldo foi atualizado.`,
        });
      } else if (updatedStatus === "failed" || updatedStatus === "expired") {
        setDepositFeedback({
          type: "error",
          text: `Depósito ${reference} terminou com estado: ${updatedStatus}.`,
        });
      } else {
        setDepositFeedback({
          type: "success",
          text: res.message || `Depósito ${reference} ainda aguarda confirmação${res.left_time ? ` (tempo restante: ${res.left_time})` : ""}.`,
        });
      }

      await loadData(true);
    } catch (err: any) {
      setDepositFeedback({
        type: "error",
        text:
          err.response?.data?.message ||
          err.message ||
          "Não foi possível verificar o estado do depósito.",
      });
    } finally {
      setCheckingRef(null);
    }
  }

  async function handleWithdrawalSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitFeedback(null);

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 50) {
      setSubmitFeedback({
        type: "error",
        text: "O valor mínimo de levantamento é 50 MT.",
      });
      return;
    }

    const cleanPhone = phoneNumber.trim();
    if (!/^8[2-7]\d{7}$/.test(cleanPhone)) {
      setSubmitFeedback({
        type: "error",
        text: "Introduza um número móvel válido de Moçambique (9 dígitos, ex.: 841234567).",
      });
      return;
    }

    setSubmitting(true);
    const idempotencyKey = `wd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    try {
      const res = await createWithdrawal(
        {
          amount: parsedAmount,
          payment_method: paymentMethod,
          client_account_number: cleanPhone,
        },
        idempotencyKey
      );

      setSubmitFeedback({
        type: "success",
        text: res.message || `Levantamento registado (${res.reference || "sem referência"}).`,
      });
      setAmount("");
      setPhoneNumber("");
      await loadData(true);
    } catch (err: any) {
      setSubmitFeedback({
        type: "error",
        text:
          err.response?.data?.message ||
          err.message ||
          "Não foi possível processar o levantamento.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  const availableNum = Number(wallet?.available_balance ?? 0);
  const pendingNum = Number(wallet?.pending_balance ?? 0);
  const currency = wallet?.currency || "MZN";

  const totalWithdrawn = withdrawals.reduce((acc, item) => {
    const val = Number(item.amount ?? 0);
    return Number.isFinite(val) ? acc + val : acc;
  }, 0);

  const navItems: Array<{ id: ActiveTab; label: string; icon: typeof Wallet }> = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "deposits", label: "Depósitos", icon: ArrowDownToLine },
    { id: "wallet", label: "Carteira", icon: Wallet },
    { id: "withdrawals", label: "Levantamentos", icon: ArrowLeftRight },
    { id: "tickets", label: "Links de Tickets", icon: Ticket },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 md:flex">
      <aside
        className={`${
          mobileMenuOpen ? "flex" : "hidden"
        } w-64 shrink-0 flex-col bg-slate-950 p-6 text-white md:flex`}
      >
        <h1 className="text-2xl font-bold">
          Vendus<span className="text-blue-400">Pay</span>
        </h1>
        <p className="mt-1 text-xs text-slate-400">CHECKOUT PLATFORM</p>

        <nav className="mt-10 space-y-2">
          {navItems.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setActiveTab(id);
                setMobileMenuOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-sm font-medium transition ${
                activeTab === id
                  ? "bg-blue-600 text-white"
                  : "text-slate-400 hover:bg-slate-900 hover:text-white"
              }`}
            >
              <Icon size={19} />
              {label}
            </button>
          ))}
        </nav>

        <div className="mt-auto rounded-2xl border border-slate-800 bg-slate-900 p-4">
          <p className="text-sm font-semibold">Carteira {currency}</p>
          <p className="mt-1 text-xs text-slate-400">
            Dados sincronizados com o backend local.
          </p>
        </div>
      </aside>

      <main className="min-w-0 flex-1 p-5 pr-5 pt-20 md:p-8 md:pr-44 md:pt-8">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="rounded-xl border bg-white p-2.5 md:hidden"
              aria-label="Abrir menu"
            >
              <Menu size={20} />
            </button>
            <div>
              <h2 className="text-2xl font-bold">
                {activeTab === "dashboard" && "Dashboard"}
                {activeTab === "deposits" && "Depósitos (Checkout Push C2B)"}
                {activeTab === "wallet" && "Carteira & Transações"}
                {activeTab === "withdrawals" && "Levantamentos"}
                {activeTab === "tickets" && "Links de Tickets"}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Saldos reais, depósitos Push C2B, histórico de movimentos e levantamentos.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={refreshing || loading}
            className="flex items-center gap-2 rounded-xl border bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
            Atualizar
          </button>
        </header>

        {pageError && (
          <div className="mt-6 flex items-center gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <AlertCircle size={18} className="shrink-0" />
            <span>{pageError}</span>
          </div>
        )}

        {/* Cartões de métricas reais */}
        <section className="mt-6 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-500">Saldo disponível</p>
              <Wallet className="text-blue-600" size={20} />
            </div>
            <p className="mt-4 text-2xl font-bold text-slate-900">
              {loading ? "A carregar..." : formatCurrency(availableNum, currency)}
            </p>
            <p className="mt-2 text-xs text-slate-400">Pronto para levantamento</p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-500">Saldo pendente</p>
              <Clock className="text-amber-600" size={20} />
            </div>
            <p className="mt-4 text-2xl font-bold text-slate-900">
              {loading ? "A carregar..." : formatCurrency(pendingNum, currency)}
            </p>
            <p className="mt-2 text-xs text-slate-400">Em processamento / reserva</p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-500">Total de levantamentos</p>
              <Send className="text-indigo-600" size={20} />
            </div>
            <p className="mt-4 text-2xl font-bold text-slate-900">
              {loading ? "A carregar..." : formatCurrency(totalWithdrawn, currency)}
            </p>
            <p className="mt-2 text-xs text-slate-400">
              {withdrawals.length} {withdrawals.length === 1 ? "registo" : "registos"}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-500">Depósitos registados</p>
              <ArrowDownToLine className="text-emerald-600" size={20} />
            </div>
            <p className="mt-4 text-2xl font-bold text-slate-900">
              {loading ? "A carregar..." : deposits.length}
            </p>
            <p className="mt-2 text-xs text-slate-400">Histórico da base de dados</p>
          </div>
        </section>

        {/* Formulário de Depósito (Push C2B) */}
        {(activeTab === "dashboard" || activeTab === "deposits") && (
          <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-5">
              <h3 className="text-lg font-bold text-slate-900">Depositar fundos (Push C2B)</h3>
              <p className="mt-1 text-sm text-slate-500">
                Valor mínimo de 10 MT. Receberá um pedido push no telemóvel para confirmar com o PIN.
              </p>
            </div>

            <form onSubmit={handleDepositSubmit} className="grid gap-4 md:grid-cols-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Valor (MT)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="10"
                  required
                  value={depositAmount}
                  onChange={(e) => setDepositAmount(e.target.value)}
                  placeholder="Ex.: 150"
                  className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm outline-none focus:border-emerald-600"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Método de pagamento
                </label>
                <select
                  value={depositMethod}
                  onChange={(e) =>
                    setDepositMethod(e.target.value as "mpesa" | "emola" | "mkesh" | "imali")
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm outline-none focus:border-emerald-600"
                >
                  <option value="mpesa">M-Pesa (mpesa)</option>
                  <option value="emola">e-Mola (emola)</option>
                  <option value="mkesh">mKesh (mkesh)</option>
                  <option value="imali">iMali (imali)</option>
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Número móvel / conta iMali
                </label>
                <input
                  type="text"
                  required
                  value={depositPhone}
                  onChange={(e) => setDepositPhone(e.target.value)}
                  placeholder="842592349"
                  className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm outline-none focus:border-emerald-600"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={depositSubmitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                >
                  <ArrowDownToLine size={16} />
                  {depositSubmitting ? "A enviar..." : "Iniciar depósito"}
                </button>
              </div>
            </form>

            {depositFeedback && (
              <div
                className={`mt-4 flex items-center gap-2 rounded-xl p-3.5 text-sm ${
                  depositFeedback.type === "success"
                    ? "bg-green-50 text-green-800"
                    : "bg-red-50 text-red-700"
                }`}
              >
                {depositFeedback.type === "success" ? (
                  <CheckCircle2 size={18} className="shrink-0" />
                ) : (
                  <AlertCircle size={18} className="shrink-0" />
                )}
                <span>{depositFeedback.text}</span>
              </div>
            )}
          </section>
        )}

        {/* Tabela de Depósitos */}
        {(activeTab === "dashboard" || activeTab === "deposits") && (
          <section className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b p-6">
              <h3 className="font-bold text-slate-900">Histórico de depósitos</h3>
              <p className="mt-1 text-sm text-slate-500">
                Registos devolvidos por /api/deposits. Use Verificar estado para consultar a VendusPay.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="p-4">Referência</th>
                    <th className="p-4">Método / Conta</th>
                    <th className="p-4">Data</th>
                    <th className="p-4">Valor</th>
                    <th className="p-4">Estado</th>
                    <th className="p-4">Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-slate-400">
                        A carregar depósitos...
                      </td>
                    </tr>
                  ) : deposits.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-slate-400">
                        Ainda não existem depósitos registados nesta conta.
                      </td>
                    </tr>
                  ) : (
                    deposits.map((dep) => {
                      const badge = statusBadge(dep.status);
                      const canCheck = ["pending", "processing"].includes(
                        (dep.status || "").toLowerCase()
                      );
                      return (
                        <tr key={dep.reference} className="border-t">
                          <td className="p-4 font-medium text-slate-900">{dep.reference}</td>
                          <td className="p-4">
                            <span className="uppercase font-semibold text-slate-700">
                              {dep.payment_method}
                            </span>{" "}
                            <span className="text-slate-500">• {dep.client_account_number}</span>
                          </td>
                          <td className="p-4 text-slate-500">{formatDate(dep.created_at)}</td>
                          <td className="p-4 font-semibold text-slate-900">
                            {formatCurrency(dep.amount, dep.currency || currency)}
                          </td>
                          <td className="p-4">
                            <span className={`rounded-full px-3 py-1 text-xs font-medium ${badge.classes}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="p-4">
                            {canCheck ? (
                              <button
                                type="button"
                                onClick={() => handleCheckDepositStatus(dep.reference)}
                                disabled={checkingRef === dep.reference}
                                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                              >
                                {checkingRef === dep.reference ? "A verificar..." : "Verificar estado"}
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Formulário de levantamento */}
        {(activeTab === "dashboard" || activeTab === "withdrawals") && (
          <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-5">
              <h3 className="text-lg font-bold text-slate-900">Solicitar levantamento</h3>
              <p className="mt-1 text-sm text-slate-500">
                Valor mínimo de 50 MT para carteiras móveis de Moçambique (M-Pesa, e-Mola, mKesh, iMali).
              </p>
            </div>

            <form onSubmit={handleWithdrawalSubmit} className="grid gap-4 md:grid-cols-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Valor (MT)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="50"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="Ex.: 100"
                  className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Método de pagamento
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) =>
                    setPaymentMethod(e.target.value as "mpesa" | "emola" | "mkesh" | "imali")
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm outline-none focus:border-blue-600"
                >
                  <option value="mpesa">M-Pesa (mpesa)</option>
                  <option value="emola">e-Mola (emola)</option>
                  <option value="mkesh">mKesh (mkesh)</option>
                  <option value="imali">iMali (imali)</option>
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Número móvel (9 dígitos)
                </label>
                <input
                  type="text"
                  required
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="841234567"
                  className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm outline-none focus:border-blue-600"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60"
                >
                  <Send size={16} />
                  {submitting ? "A enviar..." : "Pedir levantamento"}
                </button>
              </div>
            </form>

            {submitFeedback && (
              <div
                className={`mt-4 flex items-center gap-2 rounded-xl p-3.5 text-sm ${
                  submitFeedback.type === "success"
                    ? "bg-green-50 text-green-800"
                    : "bg-red-50 text-red-700"
                }`}
              >
                {submitFeedback.type === "success" ? (
                  <CheckCircle2 size={18} className="shrink-0" />
                ) : (
                  <AlertCircle size={18} className="shrink-0" />
                )}
                <span>{submitFeedback.text}</span>
              </div>
            )}
          </section>
        )}

        {/* Tabela de Levantamentos */}
        {(activeTab === "dashboard" || activeTab === "withdrawals") && (
          <section className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b p-6">
              <h3 className="font-bold text-slate-900">Histórico de levantamentos</h3>
              <p className="mt-1 text-sm text-slate-500">
                Registos devolvidos por /api/withdrawals.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="p-4">Referência</th>
                    <th className="p-4">Método / Conta</th>
                    <th className="p-4">Data</th>
                    <th className="p-4">Valor</th>
                    <th className="p-4">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        A carregar levantamentos...
                      </td>
                    </tr>
                  ) : withdrawals.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        Ainda não existem levantamentos registados nesta conta.
                      </td>
                    </tr>
                  ) : (
                    withdrawals.map((wd) => {
                      const badge = statusBadge(wd.status);
                      return (
                        <tr key={wd.reference} className="border-t">
                          <td className="p-4 font-medium text-slate-900">{wd.reference}</td>
                          <td className="p-4">
                            <span className="uppercase font-semibold text-slate-700">
                              {wd.payment_method}
                            </span>{" "}
                            <span className="text-slate-500">• {wd.phone_number}</span>
                          </td>
                          <td className="p-4 text-slate-500">{formatDate(wd.created_at)}</td>
                          <td className="p-4 font-semibold text-slate-900">
                            {formatCurrency(wd.amount, wd.currency || currency)}
                          </td>
                          <td className="p-4">
                            <span className={`rounded-full px-3 py-1 text-xs font-medium ${badge.classes}`}>
                              {badge.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Tabela de Transações da Carteira */}
        {(activeTab === "dashboard" || activeTab === "wallet") && (
          <section className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b p-6">
              <h3 className="font-bold text-slate-900">Transações da carteira</h3>
              <p className="mt-1 text-sm text-slate-500">
                Movimentos devolvidos por /api/wallet/transactions.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="p-4">Referência</th>
                    <th className="p-4">Tipo / Descrição</th>
                    <th className="p-4">Data</th>
                    <th className="p-4">Valor</th>
                    <th className="p-4">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        A carregar transações...
                      </td>
                    </tr>
                  ) : transactions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        Ainda não existem transações na carteira.
                      </td>
                    </tr>
                  ) : (
                    transactions.map((tx, idx) => {
                      const badge = statusBadge(tx.status);
                      return (
                        <tr key={`${tx.reference}-${idx}`} className="border-t">
                          <td className="p-4 font-medium text-slate-900">{tx.reference}</td>
                          <td className="p-4">
                            <span className="font-semibold text-slate-700">{tx.type}</span>
                            {tx.description ? (
                              <span className="text-slate-500"> — {tx.description}</span>
                            ) : null}
                          </td>
                          <td className="p-4 text-slate-500">{formatDate(tx.created_at)}</td>
                          <td className="p-4 font-semibold text-slate-900">
                            {formatCurrency(tx.amount, tx.currency || currency)}
                          </td>
                          <td className="p-4">
                            <span className={`rounded-full px-3 py-1 text-xs font-medium ${badge.classes}`}>
                              {badge.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <footer className="mt-8 text-center text-xs text-slate-400">
          VendusPay Checkout © 2026 — Integrado com API em ${(import.meta.env.VITE_API_URL || "http://localhost:3000").replace(/\/+$/, "")}/api
        </footer>
        {activeTab === "tickets" && <TicketLinksSection />}
      </main>
    </div>
  );
}

export default App;


