CREATE TABLE IF NOT EXISTS deposits (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    wallet_id BIGINT NOT NULL
        REFERENCES wallets(id) ON DELETE RESTRICT,

    user_id BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

    reference VARCHAR(100) NOT NULL UNIQUE,

    amount NUMERIC(20,2) NOT NULL
        CHECK (amount >= 10),

    currency CHAR(3) NOT NULL DEFAULT 'MZN',

    payment_method VARCHAR(30) NOT NULL
        CHECK (payment_method IN ('mpesa', 'emola', 'mkesh', 'imali')),

    client_account_number VARCHAR(50) NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'cancelled', 'expired')),

    partner_transaction_id VARCHAR(120) UNIQUE,

    payment_reference VARCHAR(150),

    expiration_datetime VARCHAR(50),

    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    confirmed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_deposits_wallet
ON deposits(wallet_id);

CREATE INDEX IF NOT EXISTS idx_deposits_user
ON deposits(user_id);

CREATE INDEX IF NOT EXISTS idx_deposits_status
ON deposits(status);
