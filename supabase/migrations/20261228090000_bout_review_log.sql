ALTER TABLE public.bouts
  ADD COLUMN IF NOT EXISTS review_log jsonb,
  ADD COLUMN IF NOT EXISTS total_score_a numeric,
  ADD COLUMN IF NOT EXISTS total_score_b numeric;

ALTER TABLE public.bouts
  ADD CONSTRAINT bouts_review_log_array
  CHECK (review_log IS NULL OR jsonb_typeof(review_log) = 'array');
