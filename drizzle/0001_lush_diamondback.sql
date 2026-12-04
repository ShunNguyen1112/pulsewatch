ALTER TABLE "monitors" ADD COLUMN "first_failure_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "last_failure_at" timestamp with time zone;