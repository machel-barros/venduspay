CREATE TABLE IF NOT EXISTS withdrawals (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    wallet_id BIGINT NOT NULL
        REFERENCES wallets(id) ON DELETE RESTRICT,

    user_id BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

    reference VARCHAR(64) NOT NULL UNIQUE,

    idempotency_key VARCHAR(100) UNIQUE,

    amount NUMERIC(20,2) NOT NULL
        CHECK (amount >= 50),

    currency CHAR(3) NOT NULL DEFAULT 'MZN',

    phone_number VARCHAR(15) NOT NULL,

    payment_method VARCHAR(20) NOT NULL
        CHECK (payment_method IN ('mpesa', 'emola', 'mkesh', 'imali')),

    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN (
            'pending',
            'processing',
            'completed',
            'failed',
            'cancelled',
            'reversed'
        )),

    venduspay_reference VARCHAR(100),

    failure_reason TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_withdrawals_wallet_id
ON withdrawals(wallet_id);

CREATE INDEX IF NOT EXISTS idx_withdrawals_user_id
ON withdrawals(user_id);

CREATE INDEX IF NOT EXISTS idx_withdrawals_status
ON withdrawals(status);

CREATE INDEX IF NOT EXISTS idx_withdrawals_created_at
ON withdrawals(created_at);