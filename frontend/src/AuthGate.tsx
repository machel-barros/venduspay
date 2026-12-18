import { useEffect, useState } from "react";
import Auth from "./Auth";
import App from "./App";
import type { User } from "./services/auth";
import { LogOut } from "lucide-react";

function AuthGate() {
  const [user, setUser] = useState<User | null>(() => {
    const token = localStorage.getItem("venduspay_token");
    const savedUser = localStorage.getItem("venduspay_user");

    if (!token || !savedUser) return null;

    try {
      return JSON.parse(savedUser) as User;
    } catch {
      localStorage.removeItem("venduspay_token");
      localStorage.removeItem("venduspay_user");
      return null;
    }
  });

  useEffect(() => {
    function handleUnauthorized() {
      setUser(null);
    }

    window.addEventListener("venduspay:unauthorized", handleUnauthorized);
    return () => {
      window.removeEventListener("venduspay:unauthorized", handleUnauthorized);
    };
  }, []);

  function handleLogin(userData: User, token: string) {
    localStorage.setItem("venduspay_token", token);
    localStorage.setItem("venduspay_user", JSON.stringify(userData));
    setUser(userData);
  }

  function handleLogout() {
    localStorage.removeItem("venduspay_token");
    localStorage.removeItem("venduspay_user");
    setUser(null);
  }

  if (!user) {
    return <Auth onLogin={handleLogin} />;
  }

  return (
    <>
      <App />

      <div className="fixed right-4 top-4 z-50 flex items-center gap-3 rounded-xl border bg-white p-2 shadow-lg">
        <span className="hidden text-sm font-medium text-slate-700 sm:block">
          {user.full_name}
        </span>

        <button
          onClick={handleLogout}
          className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-600 hover:bg-red-100"
        >
          <LogOut size={17} />
          Sair
        </button>
      </div>
    </>
  );
}

export default AuthGate;
