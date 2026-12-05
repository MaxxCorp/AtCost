ALTER TABLE "event" ADD COLUMN "sign_up_limit_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "sign_up_max_participants" integer;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "sign_up_max_participants_overridden" boolean DEFAULT false NOT NULL;