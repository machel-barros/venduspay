import React, { useEffect, useMemo, useState } from "react";

interface Tier {
  id: number;
  name: string;
  price: string | number;
}

interface CheckoutData {
  slug: string;
  title: string;
  description: string | null;
  currency: string;
  allowCustomAmount?: boolean;
  allow_custom_amount?: boolean;
  paymentMethods?: string[];
  tiers: Tier[];
}

const API_BASE = (import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:3000" : "https://venduspay.onrender.com")).replace(/\/+$/, "");

const METHOD_LABELS: Record<string, string> = {
  mpesa: "M-Pesa",
  emola: "e-Mola",
  mkesh: "mKesh",
  imali: "iMali",
};

const METHOD_PLACEHOLDERS: Record<string, string> = {
  mpesa: "Ex.: 841234567",
  emola: "Ex.: 861234567",
  mkesh: "Ex.: 821234567",
  imali: "Ex.: Conta ou telefone iMali",
};

export const PublicCheckoutPage: React.FC<{ slug: string }> = ({ slug }) => {
  const [data, setData] = useState<CheckoutData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [customerName, setCustomerName] = useState("");
  const [whatsappPhone, setWhatsappPhone] = useState("");
  const [provider, setProvider] = useState("mpesa");
  const [paymentPhone, setPaymentPhone] = useState("");
  const [customAmount, setCustomAmount] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<any>(null);
  const [pin] = useState("");
  const [resultMsg, setResultMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    fetch(`${API_BASE}/api/checkout-links/${encodeURIComponent(slug)}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Link de checkout nao encontrado.");
        return body as CheckoutData;
      })
      .then((body) => {
        if (!active) return;
        const linkObj = (body as CheckoutData & { link?: CheckoutData })?.link ?? body;
        setData({ ...linkObj, allowCustomAmount: Boolean(linkObj?.allowCustomAmount ?? linkObj?.allow_custom_amount), tiers: Array.isArray(linkObj?.tiers) ? linkObj.tiers : [] });
        const methods = body.paymentMethods?.length
          ? body.paymentMethods
          : ["mpesa", "emola", "mkesh", "imali"];
        setProvider((prev) => (methods.includes(prev) ? prev : methods[0]));
      })
      .catch((err) => {
        if (active) setError(err.message || "Erro ao carregar checkout.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [slug]);

  const availableMethods = useMemo(() => {
    if (data?.paymentMethods?.length) return data.paymentMethods;
    return ["mpesa", "emola", "mkesh", "imali"];
  }, [data]);

  const allowCustom = Boolean(data?.allowCustomAmount ?? data?.allow_custom_amount);
  const defaultTier = data?.tiers?.[0];

  const totalAmount = useMemo(() => {
    if (allowCustom) {
      const parsed = Number(customAmount);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
    return defaultTier ? Number(defaultTier.price) || 0 : 0;
  }, [allowCustom, customAmount, defaultTier]);

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setError(null);
    setResultMsg(null);

    if (allowCustom && totalAmount <= 0) {
      setError("Informa o valor que queres pagar.");
      return;
    }

    setSubmitting(true);
      setReceipt(null);
    try {
      const res = await fetch(`${API_BASE}/api/checkout-links/${encodeURIComponent(slug)}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName,
          whatsappPhone,
          phone: paymentPhone,
          provider,
          amount: allowCustom ? totalAmount : undefined,
          customAmount: allowCustom ? totalAmount : undefined,
          method: provider,
          pin: pin || undefined,
          selections: !allowCustom && defaultTier ? [{ tierId: defaultTier.id, qty: 1 }] : [],
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Falha ao iniciar o pagamento.");
      setReceipt(body);
      setResultMsg(body.message || `Pedido ${body.reference} criado. Confirma no telemovel.`);
    } catch (err: any) {
      setError(err.message || "Erro no pagamento.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-100">
        <p className="text-sm text-slate-300">A carregar checkout...</p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-rose-500/30 bg-slate-900 p-6 text-center">
          <p className="text-lg font-bold text-rose-400">Checkout indisponivel</p>
          <p className="mt-2 text-sm text-slate-400">{error}</p>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const activeMethodLabel = METHOD_LABELS[provider] || provider.toUpperCase();

  return (
    <div className="min-h-screen bg-slate-950 px-4 py-10 text-slate-100">
      <form
        onSubmit={handlePay}
        className="mx-auto w-full max-w-xl space-y-6 rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl"
      >
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
            Checkout Seguro
          </p>
          <h1 className="mt-1 text-2xl font-bold text-white">{data.title}</h1>
          {data.description && (
            <p className="mt-1 text-sm text-slate-400">{data.description}</p>
          )}
        </div>

        <div className="space-y-4">
          <h2 className="text-sm font-semibold text-slate-200">1. Dados do cliente</h2>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Nome completo
            </label>
            <input
              type="text"
              required
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Ex.: Ana Macamo"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Numero do WhatsApp
            </label>
            <input
              type="tel"
              required
              value={whatsappPhone}
              onChange={(e) => setWhatsappPhone(e.target.value)}
              placeholder="Ex.: 841234567"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
            />
          </div>

          {allowCustom && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Valor a pagar ({data.currency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={customAmount}
                onChange={(e) => setCustomAmount(e.target.value)}
                placeholder="Ex.: 250"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
              />
            </div>
          )}
        </div>

        <div className="space-y-4">
          <h2 className="text-sm font-semibold text-slate-200">2. Metodo de pagamento</h2>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {availableMethods.map((method) => {
              const active = provider === method;
              return (
                <button
                  key={method}
                  type="button"
                  onClick={() => setProvider(method)}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
                    active
                      ? "border-emerald-400 bg-emerald-500/20 text-emerald-300"
                      : "border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500"
                  }`}
                >
                  {METHOD_LABELS[method] || method.toUpperCase()}
                </button>
              );
            })}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Numero que vai pagar com {activeMethodLabel}
            </label>
            <input
              type="tel"
              required
              value={paymentPhone}
              onChange={(e) => setPaymentPhone(e.target.value)}
              placeholder={METHOD_PLACEHOLDERS[provider] || "Ex.: 841234567"}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {resultMsg && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs text-emerald-200">
            {resultMsg}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-800 pt-4">

          <div>
            <p className="text-xs text-slate-400">Total a pagar</p>
            <p className="text-xl font-bold text-white">
              {totalAmount.toFixed(2)} {data.currency}
            </p>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="rounded-xl bg-emerald-500 px-6 py-3 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {submitting ? "A enviar..." : "Pagar"}
          </button>
        </div>
      </form>
      {receipt && (
        <div className="mt-4 space-y-2 rounded-xl border border-amber-500/50 bg-amber-950/30 p-4 text-sm text-amber-100">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-amber-300">
              {receipt.requires_pin ? "Aguarda confirmacao no telemovel" : (receipt.message || "Pedido registado")}
            </span>
            <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-xs text-slate-200">
              {receipt.reference}
            </span>
          </div>
          <p>
            Valor: <strong>{Number(receipt.amount ?? 0).toFixed(2)} {receipt.currency || "MZN"}</strong> � {receipt.method}
          </p>
          <p className="text-xs text-amber-200/90">
            {receipt.instructions || "Aprova o pedido USSD no telemovel e introduz o PIN."}
          </p>
        </div>
      )}
    </div>
  );
};
