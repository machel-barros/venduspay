import { useEffect, useMemo, useState } from "react";
import { Ticket, Plus, Trash2, Copy, CheckCircle2, AlertCircle } from "lucide-react";

type Method = "mpesa" | "emola" | "mkesh" | "imali";

interface TierDraft {
  id: string;
  name: string;
  price: string;
  quantity_total: string;
  max_per_order: string;
}

interface TicketTier {
  id: number;
  name: string;
  price: number;
  quantity_total: number;
  quantity_sold: number;
  max_per_order: number;
}

interface CheckoutLinkData {
  slug: string;
  title: string;
  description?: string | null;
  currency: string;
  tiers: TicketTier[];
}

const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:3000").replace(/\/+$/, "");

function makeDraft(name = "", price = "500", qty = "50"): TierDraft {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    price,
    quantity_total: qty,
    max_per_order: "10",
  };
}

export function TicketLinksSection() {
  const [title, setTitle] = useState("");
    const [allowCustomAmount, setAllowCustomAmount] = useState(false);
const [slugInput, setSlugInput] = useState("");
  const [description, setDescription] = useState("");
  const [tiers, setTiers] = useState<TierDraft[]>([
    makeDraft("Normal", "500", "100"),
    makeDraft("VIP", "1500", "30"),
  ]);
  const [creating, setCreating] = useState(false);
  const [linksList, setLinksList] = useState<Array<{
    id: number;
    slug: string;
    title: string;
    currency: string;
    allow_custom_amount?: boolean;
    is_active?: boolean;
  }>>([]);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [createdSlug, setCreatedSlug] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [createMsg, setCreateMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [lookupSlug, setLookupSlug] = useState("");
  const [linkData, setLinkData] = useState<CheckoutLinkData | null>(null);
  useEffect(() => {
    loadLinks();
  }, []);
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [phone, setPhone] = useState("");
  const [method, setMethod] = useState<Method>("mpesa");
  const [loadingLink, setLoadingLink] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payMsg, setPayMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get("ticket");
    if (fromQuery) {
      setLookupSlug(fromQuery);
      void loadLink(fromQuery);
    }
  }, []);

  function updateDraft(id: string, field: keyof TierDraft, value: string) {
    setTiers((prev) => prev.map((t) => (t.id === id ? { ...t, [field]: value } : t)));
  }

  async function loadLink(targetSlug: string) {
    const clean = targetSlug.trim().toLowerCase();
    if (!clean) return;
    setLoadingLink(true);
    setPayMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/checkout-links/${encodeURIComponent(clean)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Link não encontrado.");
      setLinkData((() => { const __d = (data); const __l = __d?.link ?? __d; return __l ? { ...__l, tiers: Array.isArray(__l.tiers) ? __l.tiers : [] } : null; })());
      const initQty: Record<number, number> = {};
      (data.tiers || []).forEach((t: TicketTier) => {
        initQty[t.id] = 0;
      });
      setQuantities(initQty);
    } catch (err: any) {
      setLinkData((() => { const __d = (null); const __l = __d?.link ?? __d; return __l ? { ...__l, tiers: Array.isArray(__l.tiers) ? __l.tiers : [] } : null; })());
      setPayMsg({ type: "err", text: err?.message || "Erro ao carregar link." });
    } finally {
      setLoadingLink(false);
    }
  }

  async function handleCreateLink(e: React.FormEvent) {
    e.preventDefault();
    setCreateMsg(null);
    setCreating(true);
    try {
      const slug = (slugInput || title)
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

      const payload = {
        title: title.trim(),
        slug,
        description: description.trim() || null,
        currency: "MZN",
        allow_custom_amount: allowCustomAmount,
        tiers: tiers.map((t) => ({
          name: t.name.trim(),
          price: Number(t.price),
          quantity_total: Number(t.quantity_total),
          max_per_order: Number(t.max_per_order || 10),
        })),
      };

      const res = await fetch(`${API_BASE}/api/checkout-links`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao criar link.");

      const finalSlug = data.slug || slug;
      setCreatedSlug(finalSlug);
      setLookupSlug(finalSlug);
      setCreateMsg({ type: "ok", text: `Link "${finalSlug}" criado com sucesso.` });
      await loadLink(finalSlug);
      await loadLinks();
    } catch (err: any) {
      setCreateMsg({ type: "err", text: err?.message || "Erro ao criar link." });
    } finally {
      setCreating(false);
    }
  }

  const { totalQty, subtotal } = useMemo(() => {
    if (!linkData) return { totalQty: 0, subtotal: 0 };
    let count = 0;
    let sum = 0;
    for (const tier of linkData.tiers) {
      const q = quantities[tier.id] || 0;
      count += q;
      sum += q * Number(tier.price);
    }
    return { totalQty: count, subtotal: sum };
  }, [linkData, quantities]);

  function changeQty(tier: TicketTier, next: number) {
    const remaining = Math.max(0, tier.quantity_total - tier.quantity_sold);
    const clamped = Math.max(0, Math.min(next, remaining, tier.max_per_order));
    setQuantities((prev) => ({ ...prev, [tier.id]: clamped }));
  }

  async function handlePay(e: React.FormEvent) {
    e.preventDefault();
    if (!linkData) return;
    setPayMsg(null);

    const selections = Object.entries(quantities)
      .filter(([, q]) => q > 0)
      .map(([tierId, qty]) => ({ tierId: Number(tierId), qty }));

    if (selections.length === 0) {
      setPayMsg({ type: "err", text: "Seleciona pelo menos 1 ticket." });
      return;
    }

    setPaying(true);
    try {
      const res = await fetch(
        `${API_BASE}/api/checkout-links/${encodeURIComponent(linkData.slug)}/pay`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            phone: phone.trim(),
            provider: method,
            selections,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao iniciar pagamento.");
      setPayMsg({
        type: "ok",
        text: `Pedido #${data.orderId} enviado (${Number(data.totalAmount).toFixed(2)} ${linkData.currency}). Confirma o PIN no telemóvel.`,
      });
    } catch (err: any) {
      setPayMsg({ type: "err", text: err?.message || "Erro no pagamento." });
    } finally {
      setPaying(false);
    }
  }

  const shareUrl = createdSlug
    ? `${window.location.origin}/?ticket=${encodeURIComponent(createdSlug)}`
    : null;

    const loadLinks = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/checkout-links`);
      if (!res.ok) return;
      const data = await res.json();
      setLinksList(Array.isArray(data) ? data : data.links || []);
    } catch {
      // mantém a lista atual em caso de falha transitória
    }
  };


  async function handleDeleteLink(id: number, slug: string) {
    setDeletingId(id);
    setCreateMsg(null);
    try {
      const token = sessionStorage.getItem("vp_token");
      const res = await fetch(`${API_BASE}/api/checkout-links/${id}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Falha ao apagar link (${res.status}).`);
      setLinksList((prev) => prev.filter((item) => item.id !== id && item.slug !== slug));
      if (createdSlug === slug) setCreatedSlug(null);
      setCreateMsg({ type: "ok", text: "Link apagado com sucesso." });
    } catch (err) {
      const msg = err instanceof Error ? err.message : typeof err === "object" && err !== null && "message" in err ? String((err as { message?: unknown }).message) : "Erro ao apagar link.";
      setCreateMsg({ type: "err", text: msg });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="mt-8 space-y-8">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2">
          <Ticket className="text-blue-600" size={20} />
          <h3 className="text-lg font-bold text-slate-900">Criar link com vários tickets</h3>
        </div>

        <form onSubmit={handleCreateLink} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Título (ex.: Show Beira 2027)"
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
            />
            <input
              value={slugInput}
              onChange={(e) => setSlugInput(e.target.value)}
              placeholder="Slug opcional (ex.: show-beira-2027)"
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
            />
          </div>

          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Descrição curta (opcional)"
            className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
          />

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-700">Lotes / Tipos de ticket</span>
              <button
                type="button"
                onClick={() => setTiers((prev) => [...prev, makeDraft("", "1000", "20")])}
                className="flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
              >
                <Plus size={14} /> Adicionar ticket
              </button>
            </div>

            {tiers.map((tier) => (
              <div
                key={tier.id}
                className="grid gap-2 rounded-xl border border-slate-200 p-3 md:grid-cols-[2fr_1fr_1fr_1fr_auto]"
              >
                <input
                  required
                  value={tier.name}
                  onChange={(e) => updateDraft(tier.id, "name", e.target.value)}
                  placeholder="Nome (Normal, VIP)"
                  className="rounded-lg border px-3 py-2 text-sm"
                />
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={tier.price}
                  onChange={(e) => updateDraft(tier.id, "price", e.target.value)}
                  placeholder="Preço MZN"
                  className="rounded-lg border px-3 py-2 text-sm"
                />
                <input
                  required
                  type="number"
                  min="1"
                  value={tier.quantity_total}
                  onChange={(e) => updateDraft(tier.id, "quantity_total", e.target.value)}
                  placeholder="Stock"
                  className="rounded-lg border px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  min="1"
                  value={tier.max_per_order}
                  onChange={(e) => updateDraft(tier.id, "max_per_order", e.target.value)}
                  placeholder="Máx/pedido"
                  className="rounded-lg border px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  disabled={tiers.length === 1}
                  onClick={() => setTiers((prev) => prev.filter((t) => t.id !== tier.id))}
                  className="flex items-center justify-center rounded-lg border px-3 py-2 text-red-600 disabled:opacity-40"
                  aria-label="Remover ticket"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>

          {createMsg && (
            <div
              className={`flex items-center gap-2 rounded-xl p-3 text-sm ${
                createMsg.type === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"
              }`}
            >
              {createMsg.type === "ok" ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
              <span>{createMsg.text}</span>
            </div>
          )}

          {shareUrl && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm">
              <span className="break-all font-medium text-emerald-900">{shareUrl}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(shareUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <Copy size={13} /> {copied ? "Copiado" : "Copiar link"}
              </button>
            </div>
          )}

          
        <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
          <input
            type="checkbox"
            checked={allowCustomAmount}
            onChange={(e) => setAllowCustomAmount(e.target.checked)}
          />
          Permitir que o cliente digite o valor sozinho
        </label>
<button
            type="submit"
            disabled={creating}
            className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {creating ? "A guardar..." : "Criar link de tickets"}
          </button>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h3 className="text-lg font-bold text-slate-900">Testar checkout de um link</h3>
        <div className="mt-3 flex gap-2">
          <input
            value={lookupSlug}
            onChange={(e) => setLookupSlug(e.target.value)}
            placeholder="Digite o slug (ex.: show-beira-2027)"
            className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
          />
          <button
            type="button"
            onClick={() => void loadLink(lookupSlug)}
            disabled={loadingLink}
            className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {loadingLink ? "A buscar..." : "Carregar"}
          </button>
        </div>

        {linkData && (
          <form onSubmit={handlePay} className="mt-6 space-y-4">
            <div>
              <h4 className="text-xl font-bold text-slate-900">{linkData.title}</h4>
              {linkData.description && <p className="text-sm text-slate-500">{linkData.description}</p>}
            </div>

            <div className="space-y-2.5">
              {(Array.isArray(linkData?.tiers) ? linkData.tiers : []).map((tier) => {
                const remaining = Math.max(0, tier.quantity_total - tier.quantity_sold);
                const q = quantities[tier.id] || 0;
                return (
                  <div
                    key={tier.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">{tier.name}</div>
                      <div className="text-sm text-slate-500">
                        {Number(tier.price).toFixed(2)} {linkData.currency} • {remaining} disponíveis
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={q <= 0}
                        onClick={() => changeQty(tier, q - 1)}
                        className="h-9 w-9 rounded-lg border font-bold disabled:opacity-40"
                      >
                        -
                      </button>
                      <span className="w-8 text-center font-semibold">{q}</span>
                      <button
                        type="button"
                        disabled={remaining === 0 || q >= Math.min(remaining, tier.max_per_order)}
                        onClick={() => changeQty(tier, q + 1)}
                        className="h-9 w-9 rounded-lg border font-bold disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>

                  </div>
                );
              })}
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as Method)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm"
              >
                <option value="mpesa">M-Pesa (mpesa)</option>
                <option value="emola">e-Mola (emola)</option>
                <option value="mkesh">mKesh (mkesh)</option>
                <option value="imali">iMali (imali)</option>
              </select>
              <input
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Número móvel (ex.: 841234567)"
                className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 border-t pt-4">
              <span className="text-sm text-slate-600">
                {totalQty} ticket(s) • Total:{" "}
                <strong className="text-lg text-slate-900">
                  {subtotal.toFixed(2)} {linkData.currency}
                </strong>
              </span>
              <button
                type="submit"
                disabled={paying || totalQty === 0}
                className="rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {paying ? "A enviar..." : "Pagar tickets"}
              </button>
            </div>
          </form>
        )}

        {payMsg && (
          <div
            className={`mt-4 flex items-center gap-2 rounded-xl p-3 text-sm ${
              payMsg.type === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"
            }`}
          >
            {payMsg.type === "ok" ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
            <span>{payMsg.text}</span>
          </div>
        )}

      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 className="text-lg font-bold text-slate-900">Checkouts criados</h3>
          <button
            type="button"
            onClick={loadLinks}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Atualizar lista
          </button>
        </div>

        {linksList.length === 0 ? (
          <p className="text-sm text-slate-500">Nenhum checkout encontrado.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {linksList.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">{item.title}</span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                      {item.slug}
                    </span>
                    {item.allow_custom_amount && (
                      <span className="rounded bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700">
                        Checkout Livre
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setLookupSlug(item.slug);
                      loadLink(item.slug);
                    }}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Abrir
                  </button>
                  <button
                    type="button"
                    disabled={deletingId === item.id}
                    onClick={() => handleDeleteLink(item.id, item.slug)}
                    className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                  >
                    {deletingId === item.id ? "A apagar..." : "Apagar"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
