-- Add reversal_for self-reference to track which ledger entry a reversal is for.
ALTER TABLE commission_ledger
  ADD COLUMN IF NOT EXISTS reversal_for UUID REFERENCES commission_ledger(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_commission_ledger_reversal
  ON commission_ledger (reversal_for)
  WHERE reversal_for IS NOT NULL;
