CREATE TABLE "applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid,
	"company" text NOT NULL,
	"role" text NOT NULL,
	"job_url" text,
	"apply_method" text DEFAULT 'form' NOT NULL,
	"apply_to" text,
	"location" text,
	"salary" text,
	"status" text DEFAULT 'to_apply' NOT NULL,
	"stage" text,
	"deadline" date,
	"cv_variant" jsonb,
	"cv_locale" text,
	"email_subject" text,
	"email_body" text,
	"applied_at" timestamp with time zone,
	"sent_email_id" text,
	"contact_name" text,
	"contact_email" text,
	"notes" text,
	"via" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "application_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text DEFAULT 'note' NOT NULL,
	"stage" text,
	"contact" text,
	"body" text,
	"via" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_job_id_job_posts_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job_posts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_events" ADD CONSTRAINT "application_events_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "applications_status_idx" ON "applications" USING btree ("status","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "applications_job_url_idx" ON "applications" USING btree ("job_url");--> statement-breakpoint
CREATE INDEX "applications_apply_to_idx" ON "applications" USING btree ("apply_to");--> statement-breakpoint
CREATE INDEX "application_events_app_at_idx" ON "application_events" USING btree ("application_id","at");
