import { useState } from "react";
import { login, register } from "./services/auth";
import type { User } from "./services/auth";
import {
  Wallet,
  Mail,
  Lock,
  User as UserIcon,
  ArrowRight,
  Loader2,
} from "lucide-react";

interface AuthProps {
  onLogin: (user: User, token: string) => void;
}

function Auth({ onLogin }: AuthProps) {
  const [isRegister, setIsRegister] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setSuccess("");
    setLoading(true);

    try {
      if (isRegister) {
        await register(name, email, password);
        setSuccess("Conta criada com sucesso! Agora pode iniciar sessão.");
        setIsRegister(false);
        setPassword("");
      } else {
        const response = await login(email, password);

        if (!response.token) {
          throw new Error("Não foi possível obter o token de acesso.");
        }

        onLogin(response.user, response.token);
      }
    } catch (err: any) {
      setError(
        err.response?.data?.message ||
        err.message ||
        "Ocorreu um erro. Tente novamente."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-3xl bg-white shadow-2xl md:grid-cols-2">

        <div className="hidden flex-col justify-between bg-blue-700 p-12 text-white md:flex">
          <div>
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-white/15 p-3">
                <Wallet size={28} />
              </div>
              <h1 className="text-3xl font-bold">
                Vendus<span className="text-blue-200">Pay</span>
              </h1>
            </div>

            <p className="mt-3 text-xs tracking-[0.3em] text-blue-200">
              CHECKOUT PLATFORM
            </p>
          </div>

          <div>
            <h2 className="text-4xl font-bold leading-tight">
              Pagamentos simples. Gestão inteligente.
            </h2>
            <p className="mt-5 leading-7 text-blue-100">
              Aceda à sua plataforma para acompanhar pagamentos,
              clientes e movimentos financeiros.
            </p>
          </div>

          <p className="text-sm text-blue-200">
            VendusPay Checkout © 2026
          </p>
        </div>

        <div className="p-7 sm:p-12">
          <div className="mb-8 md:hidden">
            <h1 className="text-3xl font-bold text-slate-900">
              Vendus<span className="text-blue-600">Pay</span>
            </h1>
            <p className="text-xs tracking-widest text-slate-400">
              CHECKOUT PLATFORM
            </p>
          </div>

          <h2 className="text-3xl font-bold text-slate-900">
            {isRegister ? "Criar conta" : "Bem-vindo de volta"}
          </h2>

          <p className="mt-2 text-sm text-slate-500">
            {isRegister
              ? "Preencha os dados para criar a sua conta."
              : "Introduza os seus dados para entrar na plataforma."}
          </p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            {isRegister && (
              <div>
                <label className="mb-2 block text-sm font-medium">
                  Nome completo
                </label>
                <div className="flex items-center rounded-xl border px-4">
                  <UserIcon size={19} className="text-slate-400" />
                  <input
                    required
                    minLength={2}
                    maxLength={150}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="O seu nome"
                    className="w-full bg-transparent p-4 outline-none"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="mb-2 block text-sm font-medium">
                E-mail
              </label>
              <div className="flex items-center rounded-xl border px-4">
                <Mail size={19} className="text-slate-400" />
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="seuemail@exemplo.com"
                  className="w-full bg-transparent p-4 outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-2 block text-sm font-medium">
                Palavra-passe
              </label>
              <div className="flex items-center rounded-xl border px-4">
                <Lock size={19} className="text-slate-400" />
                <input
                  required
                  type="password"
                  minLength={8}
                  maxLength={72}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo de 8 caracteres"
                  className="w-full bg-transparent p-4 outline-none"
                />
              </div>
            </div>

            {error && (
              <div className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
                {error}
              </div>
            )}

            {success && (
              <div className="rounded-xl bg-green-50 p-3 text-sm text-green-700">
                {success}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 p-4 font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="animate-spin" size={20} />
              ) : (
                <>
                  {isRegister ? "Criar conta" : "Entrar"}
                  <ArrowRight size={19} />
                </>
              )}
            </button>
          </form>

          <div className="mt-8 text-center text-sm text-slate-500">
            {isRegister
              ? "Já tem uma conta?"
              : "Ainda não tem uma conta?"}

            <button
              type="button"
              onClick={() => {
                setIsRegister(!isRegister);
                setError("");
                setSuccess("");
              }}
              className="ml-2 font-semibold text-blue-600 hover:underline"
            >
              {isRegister ? "Iniciar sessão" : "Criar conta"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Auth;
