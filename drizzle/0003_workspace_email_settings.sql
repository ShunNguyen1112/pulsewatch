CREATE TABLE "workspace_email_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"resend_api_key" text,
	"resend_from_email" text,
	"resend_key_updated_at" timestamp with time zone,
	"resend_last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_email_settings" ADD CONSTRAINT "workspace_email_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;