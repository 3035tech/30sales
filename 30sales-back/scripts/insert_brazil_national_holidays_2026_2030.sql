-- Shared Brazilian national holiday catalog, independent of organizations.
-- Safe to re-run; existing country/date entries are preserved.
-- State/municipal holidays and optional government days (such as Carnival and
-- Corpus Christi) are excluded. Good Friday dates after 2026 are computed from Easter.

BEGIN;

CREATE TABLE IF NOT EXISTS public.campaign_national_holidays (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  country_code text NOT NULL,
  date date NOT NULL,
  name text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT campaign_national_holidays_country_date_unique UNIQUE (country_code, date),
  CONSTRAINT campaign_national_holidays_country_code_check CHECK (country_code ~ '^[A-Z]{2}$'),
  CONSTRAINT campaign_national_holidays_name_length_check CHECK (length(name) BETWEEN 2 AND 100)
);

CREATE INDEX IF NOT EXISTS campaign_national_holidays_country_date_idx
  ON public.campaign_national_holidays (country_code, date);

INSERT INTO public.campaign_national_holidays (country_code, date, name)
VALUES
  ('BR', DATE '2026-01-01', 'Confraternização Universal'),
  ('BR', DATE '2026-04-03', 'Paixão de Cristo'),
  ('BR', DATE '2026-04-21', 'Tiradentes'),
  ('BR', DATE '2026-05-01', 'Dia Mundial do Trabalho'),
  ('BR', DATE '2026-09-07', 'Independência do Brasil'),
  ('BR', DATE '2026-10-12', 'Nossa Senhora Aparecida'),
  ('BR', DATE '2026-11-02', 'Finados'),
  ('BR', DATE '2026-11-15', 'Proclamação da República'),
  ('BR', DATE '2026-11-20', 'Dia Nacional de Zumbi e da Consciência Negra'),
  ('BR', DATE '2026-12-25', 'Natal'),
  ('BR', DATE '2027-01-01', 'Confraternização Universal'),
  ('BR', DATE '2027-03-26', 'Paixão de Cristo'),
  ('BR', DATE '2027-04-21', 'Tiradentes'),
  ('BR', DATE '2027-05-01', 'Dia Mundial do Trabalho'),
  ('BR', DATE '2027-09-07', 'Independência do Brasil'),
  ('BR', DATE '2027-10-12', 'Nossa Senhora Aparecida'),
  ('BR', DATE '2027-11-02', 'Finados'),
  ('BR', DATE '2027-11-15', 'Proclamação da República'),
  ('BR', DATE '2027-11-20', 'Dia Nacional de Zumbi e da Consciência Negra'),
  ('BR', DATE '2027-12-25', 'Natal'),
  ('BR', DATE '2028-01-01', 'Confraternização Universal'),
  ('BR', DATE '2028-04-14', 'Paixão de Cristo'),
  ('BR', DATE '2028-04-21', 'Tiradentes'),
  ('BR', DATE '2028-05-01', 'Dia Mundial do Trabalho'),
  ('BR', DATE '2028-09-07', 'Independência do Brasil'),
  ('BR', DATE '2028-10-12', 'Nossa Senhora Aparecida'),
  ('BR', DATE '2028-11-02', 'Finados'),
  ('BR', DATE '2028-11-15', 'Proclamação da República'),
  ('BR', DATE '2028-11-20', 'Dia Nacional de Zumbi e da Consciência Negra'),
  ('BR', DATE '2028-12-25', 'Natal'),
  ('BR', DATE '2029-01-01', 'Confraternização Universal'),
  ('BR', DATE '2029-03-30', 'Paixão de Cristo'),
  ('BR', DATE '2029-04-21', 'Tiradentes'),
  ('BR', DATE '2029-05-01', 'Dia Mundial do Trabalho'),
  ('BR', DATE '2029-09-07', 'Independência do Brasil'),
  ('BR', DATE '2029-10-12', 'Nossa Senhora Aparecida'),
  ('BR', DATE '2029-11-02', 'Finados'),
  ('BR', DATE '2029-11-15', 'Proclamação da República'),
  ('BR', DATE '2029-11-20', 'Dia Nacional de Zumbi e da Consciência Negra'),
  ('BR', DATE '2029-12-25', 'Natal'),
  ('BR', DATE '2030-01-01', 'Confraternização Universal'),
  ('BR', DATE '2030-04-19', 'Paixão de Cristo'),
  ('BR', DATE '2030-04-21', 'Tiradentes'),
  ('BR', DATE '2030-05-01', 'Dia Mundial do Trabalho'),
  ('BR', DATE '2030-09-07', 'Independência do Brasil'),
  ('BR', DATE '2030-10-12', 'Nossa Senhora Aparecida'),
  ('BR', DATE '2030-11-02', 'Finados'),
  ('BR', DATE '2030-11-15', 'Proclamação da República'),
  ('BR', DATE '2030-11-20', 'Dia Nacional de Zumbi e da Consciência Negra'),
  ('BR', DATE '2030-12-25', 'Natal')
ON CONFLICT (country_code, date) DO NOTHING;

COMMIT;
