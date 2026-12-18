import api from "./api";

export interface WalletInfo {
  id: string;
  currency: string;
  available_balance: string;
  pending_balance: string;
  created_at?: string;
}

export interface WalletTransaction {
  id?: number | string;
  reference: string;
  type: string;
  status: string;
  amount: string;
  currency: string;
  description?: string | null;
  created_at: string;
}

export interface WithdrawalRecord {
  id?: number | string;
  reference: string;
  amount: string;
  currency: string;
  phone_number: string;
  payment_method: "mpesa" | "emola" | "mkesh" | "imali" | string;
  status: string;
  venduspay_reference?: string | null;
  failure_reason?: string | null;
  created_at: string;
  updated_at?: string;
  completed_at?: string | null;
}

export interface DepositRecord {
  id?: number | string;
  reference: string;
  amount: string;
  currency: string;
  payment_method: "mpesa" | "emola" | "mkesh" | "imali" | string;
  client_account_number: string;
  status: string;
  partner_transaction_id?: string | null;
  payment_reference?: string | null;
  expiration_datetime?: string | null;
  created_at: string;
  updated_at?: string;
  confirmed_at?: string | null;
}

export interface CreateWithdrawalPayload {
  amount: number;
  payment_method: "mpesa" | "emola" | "mkesh" | "imali";
  client_account_number: string;
}

export interface CreateWithdrawalResponse {
  success: boolean;
  message: string;
  reference?: string;
  status?: string;
  withdrawal?: WithdrawalRecord;
}

export interface CreateDepositPayload {
  amount: number;
  payment_method: "mpesa" | "emola" | "mkesh" | "imali";
  client_account_number: string;
}

export interface CreateDepositResponse {
  success: boolean;
  message: string;
  deposit?: DepositRecord;
}

export async function getWallet(): Promise<{ success: boolean; wallet: WalletInfo }> {
  const response = await api.get("/wallet");
  return response.data;
}

export async function getWalletTransactions(): Promise<{
  success: boolean;
  transactions: WalletTransaction[];
}> {
  const response = await api.get("/wallet/transactions");
  return response.data;
}

export async function getWithdrawals(): Promise<{
  success: boolean;
  withdrawals: WithdrawalRecord[];
}> {
  const response = await api.get("/withdrawals");
  return response.data;
}

export async function createWithdrawal(
  payload: CreateWithdrawalPayload,
  idempotencyKey?: string
): Promise<CreateWithdrawalResponse> {
  const headers: Record<string, string> = {};
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }

  const response = await api.post("/withdrawals", payload, { headers });
  return response.data;
}

export async function getDeposits(): Promise<{
  success: boolean;
  deposits: DepositRecord[];
}> {
  const response = await api.get("/deposits");
  return response.data;
}

export async function createDeposit(
  payload: CreateDepositPayload
): Promise<CreateDepositResponse> {
  const response = await api.post("/deposits", payload);
  return response.data;
}

export async function checkDepositStatus(reference: string): Promise<{
  success: boolean;
  deposit?: DepositRecord;
  remote_status?: string;
  left_time?: string | null;
  message?: string;
}> {
  const response = await api.get(`/deposits/${encodeURIComponent(reference)}/status`);
  return response.data;
}