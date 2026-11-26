-- Link and note for each sale record, matching buy_rounds.link_url / note.
ALTER TABLE public.realized_trades ADD COLUMN IF NOT EXISTS link_url TEXT;
ALTER TABLE public.realized_trades ADD COLUMN IF NOT EXISTS note TEXT;
