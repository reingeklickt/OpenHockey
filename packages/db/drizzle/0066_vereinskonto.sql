CREATE TABLE "office_accounts" (
	"club_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"directory" text NOT NULL,
	"client_id" text NOT NULL,
	"client_secret_enc" text NOT NULL,
	"secret_expires_on" date,
	"expiry_notified_at" timestamp with time zone,
	"contract_on" date NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "office_accounts_club_id_provider_pk" PRIMARY KEY("club_id","provider"),
	CONSTRAINT "office_accounts_provider" CHECK ("office_accounts"."provider" IN ('google', 'microsoft'))
);
--> statement-breakpoint
CREATE TABLE "office_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"subject" text NOT NULL,
	"label" text NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "office_pending_sign_ins" (
	"identifier" text PRIMARY KEY NOT NULL,
	"identity_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "office_states" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"purpose" text NOT NULL,
	"club_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"user_id" uuid,
	"secrets_enc" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "office_states_purpose" CHECK (("office_states"."purpose" = 'login' AND "office_states"."user_id" IS NULL) OR ("office_states"."purpose" = 'link' AND "office_states"."user_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "office_identity_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "office_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "office_accounts" ADD CONSTRAINT "office_accounts_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_accounts" ADD CONSTRAINT "office_accounts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_identities" ADD CONSTRAINT "office_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_identities" ADD CONSTRAINT "office_identities_account_fk" FOREIGN KEY ("club_id","provider") REFERENCES "public"."office_accounts"("club_id","provider") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_states" ADD CONSTRAINT "office_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_states" ADD CONSTRAINT "office_states_account_fk" FOREIGN KEY ("club_id","provider") REFERENCES "public"."office_accounts"("club_id","provider") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "office_identities_subject_idx" ON "office_identities" USING btree ("club_id","provider","subject");--> statement-breakpoint
CREATE UNIQUE INDEX "office_identities_user_idx" ON "office_identities" USING btree ("user_id","club_id","provider");--> statement-breakpoint
CREATE INDEX "office_states_expires_idx" ON "office_states" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_office_identity_id_office_identities_id_fk" FOREIGN KEY ("office_identity_id") REFERENCES "public"."office_identities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_office_identity_idx" ON "sessions" USING btree ("office_identity_id");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_office_complete" CHECK (("sessions"."office_identity_id" IS NULL) = ("sessions"."office_expires_at" IS NULL));