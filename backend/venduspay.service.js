const BASE_URL = process.env.VENDUSPAY_BASE_URL;
const API_KEY = process.env.VENDUSPAY_API_KEY;
const BUSINESS_ACCOUNT =
  process.env.VENDUSPAY_BUSINESS_ACCOUNT || process.env.VENDUSPAY_CLIENT_ID;

function getHeaders() {
  if (!BASE_URL || !API_KEY || !BUSINESS_ACCOUNT) {
    throw new Error("Configuração da VendusPay incompleta.");
  }

  return {
    Authorization: `Bearer ${API_KEY}`,
    "X-Client-Id": BUSINESS_ACCOUNT,
    "X-Business-Account": BUSINESS_ACCOUNT,
    "Content-Type": "application/json",
  };
}

function getCleanBaseUrl() {
  return BASE_URL.replace(/\/+$/, "");
}

async function requestVendusPay(path, { method = "GET", body } = {}) {
  const url = `${getCleanBaseUrl()}${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);

  try {
    const options = {
      method,
      headers: getHeaders(),
      signal: controller.signal,
    };

    if (body !== undefined) {
      options.body = JSON.stringify(body);
    }

    const response = await fetch(url, options);
    const responseText = await response.text();

    let data;
    let parsedJson = true;

    try {
      data = responseText ? JSON.parse(responseText) : {};
    } catch {
      parsedJson = false;
      data = { message: "Resposta não JSON recebida da VendusPay." };
    }

    if (!response.ok) {
      console.error(
        `[VendusPay ${method} ${path}] HTTP ${response.status}:`,
        JSON.stringify(data)
      );
    }

    return {
      success: response.ok && parsedJson,
      httpStatus: response.status,
      parsedJson,
      data,
    };
  } catch (error) {
    if (error.name === "AbortError") {
      const timeoutError = new Error(
        "Tempo limite excedido. O resultado do pedido é desconhecido; verificar na VendusPay antes de tentar novamente."
      );
      timeoutError.unknownOutcome = true;
      throw timeoutError;
    }

    const networkError = new Error(
      "Falha de comunicação com a VendusPay. O resultado do pedido pode ser desconhecido."
    );
    networkError.unknownOutcome = true;
    throw networkError;
  } finally {
    clearTimeout(timeout);
  }
}

async function createPayout({
  amount,
  payment_method,
  client_account_number,
}) {
  return requestVendusPay("/payouts", {
    method: "POST",
    body: {
      amount,
      payment_method,
      client_account_number,
    },
  });
}

async function createPushPayment({
  amount,
  payment_method,
  client_account_number,
}) {
  return requestVendusPay("/payments", {
    method: "POST",
    body: {
      amount: String(amount),
      payment_method,
      payment_type: "push",
      transaction_type: "C2B",
      client_account_number,
      business_account: BUSINESS_ACCOUNT,
    },
  });
}

async function getPaymentStatus({
  partner_transaction_id,
  payment_type = "push",
}) {
  const params = new URLSearchParams({
    partner_transaction_id,
    payment_type,
  });

  return requestVendusPay(`/payments/status?${params.toString()}`, {
    method: "GET",
  });
}

module.exports = {
  createPayout,
  createPushPayment,
  getPaymentStatus,
};