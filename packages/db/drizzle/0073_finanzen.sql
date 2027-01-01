-- M29 Finanzen, Teil A (docs/Finanzen-Plan.md): Angaben des Vereins, Zahler und Empfänger, offene Posten, Zahlungen, Rechnungen mit Nummernkreis und Belegen.
-- Nur neue Tabellen und Trigger; solange das Modul „finance“ aus ist (Standard), bleibt alles leer. Bereits ausgestellte Belege schützt die Datenbank selbst.
CREATE TABLE "claim_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text,
	"booked_on" date NOT NULL,
	"reverses_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claim_adjustments_ck" CHECK ("claim_adjustments"."amount" <> 0 AND "claim_adjustments"."kind" IN ('cancellation', 'correction', 'waiver', 'write_off'))
);
--> statement-breakpoint
CREATE TABLE "claim_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"text" text NOT NULL,
	"net" bigint NOT NULL,
	"tax" bigint NOT NULL,
	"tax_rate" integer NOT NULL,
	"category_id" uuid,
	"sphere" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"direction" text DEFAULT 'receivable' NOT NULL,
	"party_id" uuid NOT NULL,
	"payer_id" uuid,
	"amount" bigint NOT NULL,
	"issued_on" date NOT NULL,
	"due_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claims_ck" CHECK ("claims"."amount" > 0 AND "claims"."direction" IN ('receivable', 'payable'))
);
--> statement-breakpoint
CREATE TABLE "finance_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sphere" integer NOT NULL,
	"tax_rate" integer NOT NULL,
	"tax_reason" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "finance_categories_ck" CHECK ("finance_categories"."sphere" IN (1, 2, 3, 4, 9) AND "finance_categories"."tax_rate" BETWEEN 0 AND 2500)
);
--> statement-breakpoint
CREATE TABLE "finance_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"data" "bytea" NOT NULL,
	"party_id" uuid,
	"doc_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid,
	"user_name" text,
	"op" text NOT NULL,
	"subject" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_parties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"street" text,
	"postal_code" text,
	"city" text,
	"country" text DEFAULT 'DE' NOT NULL,
	"email" text,
	"entry_id" uuid,
	"blocked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_requests" (
	"club_id" uuid NOT NULL,
	"key" text NOT NULL,
	"op" text NOT NULL,
	"hash" text NOT NULL,
	"response" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_requests_club_id_key_pk" PRIMARY KEY("club_id","key")
);
--> statement-breakpoint
CREATE TABLE "finance_settings" (
	"club_id" uuid PRIMARY KEY NOT NULL,
	"legal_name" text,
	"street" text,
	"postal_code" text,
	"city" text,
	"country" text DEFAULT 'DE' NOT NULL,
	"tax_number" text,
	"vat_id" text,
	"fiscal_year_start" text DEFAULT '01-01' NOT NULL,
	"dues_year_start" text DEFAULT '01-01' NOT NULL,
	"payment_days" integer DEFAULT 14 NOT NULL,
	"invoice_note" text,
	"high_turnover" boolean DEFAULT false NOT NULL,
	"hold_since" timestamp with time zone,
	"hold" jsonb,
	CONSTRAINT "finance_settings_year_ck" CHECK ("finance_settings"."fiscal_year_start" ~ '^(0[1-9]|1[0-2])-01$' AND "finance_settings"."dues_year_start" ~ '^(0[1-9]|1[0-2])-01$'),
	CONSTRAINT "finance_settings_hold_ck" CHECK ("finance_settings"."hold_since" IS NOT NULL OR "finance_settings"."hold" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "finance_tax_status" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"small_business" boolean NOT NULL,
	"taxation" text NOT NULL,
	"vat_returns" text NOT NULL,
	CONSTRAINT "finance_tax_status_ck" CHECK ("finance_tax_status"."taxation" IN ('accrual', 'cash') AND "finance_tax_status"."vat_returns" IN ('none', 'monthly', 'quarterly', 'yearly'))
);
--> statement-breakpoint
CREATE TABLE "fiscal_years" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"still_needed" boolean DEFAULT false NOT NULL,
	CONSTRAINT "fiscal_years_range_ck" CHECK ("fiscal_years"."ends_on" >= "fiscal_years"."starts_on")
);
--> statement-breakpoint
CREATE TABLE "invoice_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"text" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price" bigint NOT NULL,
	"tax_rate" integer NOT NULL,
	"tax_reason" text,
	"category_id" uuid,
	"net" bigint NOT NULL,
	"tax" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"kind" text DEFAULT 'invoice' NOT NULL,
	"number" text,
	"year" integer,
	"seq" integer,
	"issued_on" date,
	"party_id" uuid,
	"payer_id" uuid,
	"service_from" date,
	"service_to" date,
	"payment_days" integer DEFAULT 14 NOT NULL,
	"due_on" date,
	"account_id" uuid,
	"note" text,
	"sender" jsonb,
	"recipient" jsonb,
	"tax_groups" jsonb,
	"small_business" boolean DEFAULT false NOT NULL,
	"cash_taxation" boolean DEFAULT false NOT NULL,
	"net" bigint DEFAULT 0 NOT NULL,
	"tax" bigint DEFAULT 0 NOT NULL,
	"gross" bigint DEFAULT 0 NOT NULL,
	"claim_id" uuid,
	"cancels_id" uuid,
	"cancel_reason" text,
	"pdf_file_id" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"recreated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_state_ck" CHECK (CASE "invoices"."status"
    WHEN 'draft' THEN "invoices"."kind" = 'invoice' AND "invoices"."number" IS NULL AND "invoices"."seq" IS NULL AND "invoices"."issued_on" IS NULL AND "invoices"."claim_id" IS NULL AND "invoices"."cancels_id" IS NULL
    WHEN 'issued' THEN "invoices"."number" IS NOT NULL AND "invoices"."year" IS NOT NULL AND "invoices"."seq" IS NOT NULL AND "invoices"."issued_on" IS NOT NULL AND "invoices"."party_id" IS NOT NULL AND "invoices"."sender" IS NOT NULL AND "invoices"."recipient" IS NOT NULL AND "invoices"."tax_groups" IS NOT NULL
      AND "invoices"."gross" = "invoices"."net" + "invoices"."tax" AND CASE "invoices"."kind" WHEN 'invoice' THEN "invoices"."claim_id" IS NOT NULL AND "invoices"."cancels_id" IS NULL AND "invoices"."gross" > 0 WHEN 'cancellation' THEN "invoices"."claim_id" IS NULL AND "invoices"."cancels_id" IS NOT NULL AND "invoices"."gross" < 0 ELSE false END
    ELSE false END)
);
--> statement-breakpoint
CREATE TABLE "money_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"holder" text,
	"iban" text,
	"bic" text,
	"archived_at" timestamp with time zone,
	CONSTRAINT "money_accounts_kind_ck" CHECK (("money_accounts"."kind" = 'bank' AND "money_accounts"."iban" IS NOT NULL) OR ("money_accounts"."kind" = 'cash' AND "money_accounts"."iban" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "number_series" (
	"club_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"year" integer DEFAULT 0 NOT NULL,
	"last" integer NOT NULL,
	CONSTRAINT "number_series_club_id_kind_year_pk" PRIMARY KEY("club_id","kind","year"),
	CONSTRAINT "number_series_ck" CHECK ("number_series"."kind" IN ('invoice', 'party') AND "number_series"."last" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"reverses_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_allocations_amount_ck" CHECK ("payment_allocations"."amount" <> 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"party_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"paid_on" date NOT NULL,
	"amount" bigint NOT NULL,
	"text" text,
	"reverses_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_amount_ck" CHECK ("payments"."amount" <> 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "claims_id_club_uq" ON "claims" USING btree ("id","club_id");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_categories_id_club_uq" ON "finance_categories" USING btree ("id","club_id");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_files_id_club_uq" ON "finance_files" USING btree ("id","club_id");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_parties_id_club_uq" ON "finance_parties" USING btree ("id","club_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_id_club_uq" ON "invoices" USING btree ("id","club_id");--> statement-breakpoint
CREATE UNIQUE INDEX "money_accounts_id_club_uq" ON "money_accounts" USING btree ("id","club_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_id_club_uq" ON "payments" USING btree ("id","club_id");--> statement-breakpoint
ALTER TABLE "claim_adjustments" ADD CONSTRAINT "claim_adjustments_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_adjustments" ADD CONSTRAINT "claim_adjustments_reverses_id_claim_adjustments_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."claim_adjustments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_adjustments" ADD CONSTRAINT "claim_adjustments_claim_club_fk" FOREIGN KEY ("claim_id","club_id") REFERENCES "public"."claims"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_lines" ADD CONSTRAINT "claim_lines_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_lines" ADD CONSTRAINT "claim_lines_claim_club_fk" FOREIGN KEY ("claim_id","club_id") REFERENCES "public"."claims"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_lines" ADD CONSTRAINT "claim_lines_category_club_fk" FOREIGN KEY ("category_id","club_id") REFERENCES "public"."finance_categories"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_party_club_fk" FOREIGN KEY ("party_id","club_id") REFERENCES "public"."finance_parties"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_payer_club_fk" FOREIGN KEY ("payer_id","club_id") REFERENCES "public"."finance_parties"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_categories" ADD CONSTRAINT "finance_categories_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_files" ADD CONSTRAINT "finance_files_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_files" ADD CONSTRAINT "finance_files_party_club_fk" FOREIGN KEY ("party_id","club_id") REFERENCES "public"."finance_parties"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_log" ADD CONSTRAINT "finance_log_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_parties" ADD CONSTRAINT "finance_parties_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_parties" ADD CONSTRAINT "finance_parties_entry_club_fk" FOREIGN KEY ("entry_id","club_id") REFERENCES "public"."address_entries"("id","club_id") ON DELETE SET NULL ("entry_id");--> statement-breakpoint
ALTER TABLE "finance_requests" ADD CONSTRAINT "finance_requests_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_tax_status" ADD CONSTRAINT "finance_tax_status_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_years" ADD CONSTRAINT "fiscal_years_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_club_fk" FOREIGN KEY ("invoice_id","club_id") REFERENCES "public"."invoices"("id","club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_category_club_fk" FOREIGN KEY ("category_id","club_id") REFERENCES "public"."finance_categories"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_party_club_fk" FOREIGN KEY ("party_id","club_id") REFERENCES "public"."finance_parties"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payer_club_fk" FOREIGN KEY ("payer_id","club_id") REFERENCES "public"."finance_parties"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_account_club_fk" FOREIGN KEY ("account_id","club_id") REFERENCES "public"."money_accounts"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_claim_club_fk" FOREIGN KEY ("claim_id","club_id") REFERENCES "public"."claims"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_cancels_club_fk" FOREIGN KEY ("cancels_id","club_id") REFERENCES "public"."invoices"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_pdf_club_fk" FOREIGN KEY ("pdf_file_id","club_id") REFERENCES "public"."finance_files"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_accounts" ADD CONSTRAINT "money_accounts_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "number_series" ADD CONSTRAINT "number_series_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_reverses_id_payment_allocations_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."payment_allocations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_club_fk" FOREIGN KEY ("payment_id","club_id") REFERENCES "public"."payments"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_claim_club_fk" FOREIGN KEY ("claim_id","club_id") REFERENCES "public"."claims"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_reverses_id_payments_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_party_club_fk" FOREIGN KEY ("party_id","club_id") REFERENCES "public"."finance_parties"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_account_club_fk" FOREIGN KEY ("account_id","club_id") REFERENCES "public"."money_accounts"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claim_adjustments_claim_idx" ON "claim_adjustments" USING btree ("claim_id");--> statement-breakpoint
CREATE UNIQUE INDEX "claim_adjustments_reverses_uq" ON "claim_adjustments" USING btree ("reverses_id") WHERE "claim_adjustments"."reverses_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "claim_lines_position_uq" ON "claim_lines" USING btree ("claim_id","position");--> statement-breakpoint
CREATE INDEX "claim_lines_category_idx" ON "claim_lines" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "claims_club_due_idx" ON "claims" USING btree ("club_id","due_on");--> statement-breakpoint
CREATE INDEX "claims_party_idx" ON "claims" USING btree ("party_id");--> statement-breakpoint
CREATE INDEX "claims_payer_idx" ON "claims" USING btree ("payer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_categories_club_name_uq" ON "finance_categories" USING btree ("club_id",lower("name"));--> statement-breakpoint
CREATE INDEX "finance_files_party_idx" ON "finance_files" USING btree ("party_id");--> statement-breakpoint
CREATE INDEX "finance_files_club_date_idx" ON "finance_files" USING btree ("club_id","doc_date");--> statement-breakpoint
CREATE INDEX "finance_log_club_at_idx" ON "finance_log" USING btree ("club_id","at");--> statement-breakpoint
CREATE INDEX "finance_log_user_idx" ON "finance_log" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_parties_club_number_uq" ON "finance_parties" USING btree ("club_id","number");--> statement-breakpoint
CREATE INDEX "finance_parties_club_name_idx" ON "finance_parties" USING btree ("club_id",lower("name"));--> statement-breakpoint
CREATE INDEX "finance_parties_entry_idx" ON "finance_parties" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "finance_requests_created_idx" ON "finance_requests" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_tax_status_club_from_uq" ON "finance_tax_status" USING btree ("club_id","valid_from");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_lines_position_uq" ON "invoice_lines" USING btree ("invoice_id","position");--> statement-breakpoint
CREATE INDEX "invoice_lines_category_idx" ON "invoice_lines" USING btree ("category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_club_number_uq" ON "invoices" USING btree ("club_id","year","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_cancels_uq" ON "invoices" USING btree ("cancels_id") WHERE "invoices"."cancels_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_claim_uq" ON "invoices" USING btree ("claim_id") WHERE "invoices"."claim_id" is not null;--> statement-breakpoint
CREATE INDEX "invoices_club_issued_idx" ON "invoices" USING btree ("club_id","issued_on");--> statement-breakpoint
CREATE INDEX "invoices_party_idx" ON "invoices" USING btree ("party_id");--> statement-breakpoint
CREATE INDEX "invoices_payer_idx" ON "invoices" USING btree ("payer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "money_accounts_club_name_uq" ON "money_accounts" USING btree ("club_id",lower("name"));--> statement-breakpoint
CREATE INDEX "payment_allocations_payment_idx" ON "payment_allocations" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_claim_idx" ON "payment_allocations" USING btree ("claim_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_allocations_reverses_uq" ON "payment_allocations" USING btree ("reverses_id") WHERE "payment_allocations"."reverses_id" is not null;--> statement-breakpoint
CREATE INDEX "payments_party_idx" ON "payments" USING btree ("party_id");--> statement-breakpoint
CREATE INDEX "payments_club_paid_idx" ON "payments" USING btree ("club_id","paid_on");--> statement-breakpoint
CREATE INDEX "payments_account_idx" ON "payments" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_reverses_uq" ON "payments" USING btree ("reverses_id") WHERE "payments"."reverses_id" is not null;--> statement-breakpoint
ALTER TABLE "fiscal_years" ADD CONSTRAINT "fiscal_years_overlap_ex" EXCLUDE USING gist ("club_id" WITH =, daterange("starts_on", "ends_on", '[]') WITH &&);--> statement-breakpoint

-- Belege sind unveränderlich. Löschen darf sie nur der Löschlauf nach Ablauf der Frist; er schaltet dafür `openhockey.finance_cleanup` in seiner Transaktion ein.
CREATE FUNCTION finance_keep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND coalesce(current_setting('openhockey.finance_cleanup', true), '') = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Belege der Finanzen sind unveränderlich (%)', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;--> statement-breakpoint
CREATE TRIGGER claims_keep BEFORE UPDATE OR DELETE ON "claims" FOR EACH ROW EXECUTE FUNCTION finance_keep();--> statement-breakpoint
CREATE TRIGGER claim_lines_keep BEFORE UPDATE OR DELETE ON "claim_lines" FOR EACH ROW EXECUTE FUNCTION finance_keep();--> statement-breakpoint
CREATE TRIGGER claim_adjustments_keep BEFORE UPDATE OR DELETE ON "claim_adjustments" FOR EACH ROW EXECUTE FUNCTION finance_keep();--> statement-breakpoint
CREATE TRIGGER payments_keep BEFORE UPDATE OR DELETE ON "payments" FOR EACH ROW EXECUTE FUNCTION finance_keep();--> statement-breakpoint
CREATE TRIGGER payment_allocations_keep BEFORE UPDATE OR DELETE ON "payment_allocations" FOR EACH ROW EXECUTE FUNCTION finance_keep();--> statement-breakpoint
CREATE TRIGGER finance_files_keep BEFORE UPDATE OR DELETE ON "finance_files" FOR EACH ROW EXECUTE FUNCTION finance_keep();--> statement-breakpoint
CREATE TRIGGER finance_log_keep BEFORE UPDATE OR DELETE ON "finance_log" FOR EACH ROW EXECUTE FUNCTION finance_keep();--> statement-breakpoint

-- Rechnung: Entwürfe sind frei; an einer ausgestellten Rechnung wird nur einmal die fertige PDF-Datei eingetragen.
CREATE FUNCTION invoice_keep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'draft' THEN RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'DELETE' AND coalesce(current_setting('openhockey.finance_cleanup', true), '') = 'on' THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' AND OLD.pdf_file_id IS NULL AND NEW.pdf_file_id IS NOT NULL
    AND to_jsonb(NEW) - 'pdf_file_id' = to_jsonb(OLD) - 'pdf_file_id' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Eine ausgestellte Rechnung ist unveränderlich' USING ERRCODE = 'restrict_violation';
END $$;--> statement-breakpoint
CREATE TRIGGER invoices_keep BEFORE UPDATE OR DELETE ON "invoices" FOR EACH ROW EXECUTE FUNCTION invoice_keep();--> statement-breakpoint
-- Zeilen: nur solange die Rechnung ein Entwurf ist. Beim Löschen der Rechnung selbst ist sie schon weg, dann entscheidet der Trigger oben.
CREATE FUNCTION invoice_line_keep() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE x uuid;
BEGIN
  FOREACH x IN ARRAY CASE TG_OP WHEN 'INSERT' THEN ARRAY[NEW.invoice_id] WHEN 'DELETE' THEN ARRAY[OLD.invoice_id] ELSE ARRAY[OLD.invoice_id, NEW.invoice_id] END LOOP
    IF EXISTS (SELECT 1 FROM invoices i WHERE i.id = x AND i.status = 'issued')
      AND NOT (TG_OP = 'DELETE' AND coalesce(current_setting('openhockey.finance_cleanup', true), '') = 'on') THEN
      RAISE EXCEPTION 'Eine ausgestellte Rechnung ist unveränderlich' USING ERRCODE = 'restrict_violation';
    END IF;
  END LOOP;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;--> statement-breakpoint
CREATE TRIGGER invoice_lines_keep BEFORE INSERT OR UPDATE OR DELETE ON "invoice_lines" FOR EACH ROW EXECUTE FUNCTION invoice_line_keep();--> statement-breakpoint

-- Verknüpfte Zahler und Empfänger folgen dem Adressbuch, egal welche Route dort schreibt. Ausgestellte Rechnungen tragen eigene Kopien.
CREATE FUNCTION finance_party_sync(entry uuid) RETURNS void LANGUAGE sql AS $$
  UPDATE finance_parties p SET name = n.name, street = e.street, postal_code = e.postal_code, city = e.city, country = e.country, email = e.email
  FROM address_entries e JOIN address_entry_people n ON n.id = e.id
  WHERE e.id = entry AND p.entry_id = e.id
    AND (p.name, p.street, p.postal_code, p.city, p.country, p.email) IS DISTINCT FROM (n.name, e.street, e.postal_code, e.city, e.country, e.email)
$$;--> statement-breakpoint
CREATE FUNCTION finance_party_of_entry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE finance_parties SET blocked_at = coalesce(blocked_at, now()), email = NULL WHERE entry_id = OLD.id;
    RETURN OLD;
  END IF;
  PERFORM finance_party_sync(NEW.id);
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER finance_party_entry_changed AFTER UPDATE ON "address_entries" FOR EACH ROW EXECUTE FUNCTION finance_party_of_entry();--> statement-breakpoint
CREATE TRIGGER finance_party_entry_deleted BEFORE DELETE ON "address_entries" FOR EACH ROW EXECUTE FUNCTION finance_party_of_entry();--> statement-breakpoint
CREATE FUNCTION finance_party_of_player() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM finance_party_sync(e.id) FROM address_entries e WHERE e.player_id = NEW.id;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER finance_party_player_renamed AFTER UPDATE OF "first_name", "last_name" ON "players" FOR EACH ROW WHEN (NEW.anonymized_at IS NULL) EXECUTE FUNCTION finance_party_of_player();
--> statement-breakpoint

-- Offen ist immer Betrag + Korrekturen − Zuordnungen, hier an einer Stelle gerechnet.
CREATE VIEW "claim_balances" AS
  SELECT c.id, c.club_id, c.direction, c.party_id, c.payer_id, c.amount, c.issued_on, c.due_on,
    a.adjusted, l.allocated, c.amount + a.adjusted - l.allocated AS open, a.cancelled
  FROM claims c
  CROSS JOIN LATERAL (SELECT coalesce(sum(x.amount), 0)::bigint AS adjusted, coalesce(bool_or(x.kind = 'cancellation'), false) AS cancelled FROM claim_adjustments x WHERE x.claim_id = c.id) a
  CROSS JOIN LATERAL (SELECT coalesce(sum(x.amount), 0)::bigint AS allocated FROM payment_allocations x WHERE x.claim_id = c.id) l;--> statement-breakpoint
-- `rest`: was von einem Eingang noch keinem Posten zugeordnet ist. Zurückgenommene Zahlungen und ihre Gegenzeilen heben sich auf und haben keinen Rest.
CREATE VIEW "payment_balances" AS
  SELECT p.id, p.club_id, p.party_id, p.amount, l.allocated, r.reversed,
    CASE WHEN r.reversed OR p.reverses_id IS NOT NULL OR p.amount < 0 THEN 0 ELSE p.amount - l.allocated END AS rest
  FROM payments p
  CROSS JOIN LATERAL (SELECT coalesce(sum(x.amount), 0)::bigint AS allocated FROM payment_allocations x WHERE x.payment_id = p.id) l
  CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM payments x WHERE x.reverses_id = p.id) AS reversed) r;
