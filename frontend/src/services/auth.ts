
import api from "./api";

export interface User {
  id: number;
  full_name: string;
  email: string;
  role: string;
}

interface AuthResponse {
  success: boolean;
  message: string;
  token?: string;
  user: User;
}

export async function register(
  full_name: string,
  email: string,
  password: string
): Promise<AuthResponse> {
  const response = await api.post("/auth/register", {
    full_name,
    email,
    password,
  });

  return response.data;
}

export async function login(
  email: string,
  password: string
): Promise<AuthResponse> {
  const response = await api.post("/auth/login", {
    email,
    password,
  });

  return response.data;
}
