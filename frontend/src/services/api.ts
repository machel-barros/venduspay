import axios from "axios";

const api = axios.create({
  baseURL: `${(import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:3000" : "https://venduspay.onrender.com")).replace(/\/+$/, "")}/api`,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("venduspay_token");
  if (token) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem("venduspay_token");
      localStorage.removeItem("venduspay_user");
      window.dispatchEvent(new Event("venduspay:unauthorized"));
    }
    return Promise.reject(error);
  }
);

export default api;
