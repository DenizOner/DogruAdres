import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** Job Board append-only source audit plus durable relay outbox. The unified
 * timeline projection is created only by the authenticated audit relay. */
export class Migration20261225200000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "da_job_board_audit_event" (
      "id" text not null,
      "module" text not null default 'dogruadres-job-board' check("module"='dogruadres-job-board'),
      "organization_id" text not null,
      "actor_person_id" text not null,
      "actor_type" text not null check("actor_type" in ('user','member','customer')),
      "actor_id" text not null,
      "role_context" text not null check("role_context" in ('owner','admin','member','candidate','platform_staff')),
      "action" text not null check("action" in (
        'listing.created','listing.updated','listing.submitted','listing.closed',
        'listing.approved','listing.rejected','listing.suspended','listing.removed',
        'application.submitted','application.reviewing','application.accepted','application.rejected',
        'candidate_profile.updated'
      )),
      "resource" text not null check("resource" in ('job_listing','job_application','job_candidate_profile')),
      "target_id" text not null,
      "occurred_at" timestamptz not null,
      "changed_fields" jsonb not null default '{}'::jsonb,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_job_board_audit_event_pkey" primary key("id"),
      constraint "da_job_board_audit_event_actor_person_fk" foreign key("actor_person_id") references "da_person"("id") on update cascade,
      constraint "da_job_board_audit_event_actor_role_action" check(
        ("role_context"='platform_staff' and "action" in ('listing.approved','listing.rejected','listing.suspended','listing.removed'))
        or ("role_context"='candidate' and "action" in ('application.submitted','candidate_profile.updated'))
        or ("role_context" in ('owner','admin','member') and "action" not in ('listing.approved','listing.rejected','listing.suspended','listing.removed','candidate_profile.updated'))
      ),
      constraint "da_job_board_audit_event_action_resource" check(
        ("action" like 'listing.%' and "resource"='job_listing')
        or ("action" like 'application.%' and "resource"='job_application')
        or ("action"='candidate_profile.updated' and "resource"='job_candidate_profile')
      ),
      constraint "da_job_board_audit_event_candidate_scope" check(
        ("role_context"='candidate' and
          (("action"='candidate_profile.updated' and "organization_id"='platform')
           or ("action"='application.submitted' and "organization_id"<>'platform')))
        or ("role_context"<>'candidate' and "organization_id"<>'platform')
      )
    );`)
    this.addSql(`create index if not exists "IDX_da_job_board_audit_event_org_time"
      on "da_job_board_audit_event"("organization_id","occurred_at","id") where deleted_at is null;`)
    this.addSql(`create function "da_job_board_audit_event_reject_mutation"() returns trigger
      language plpgsql as $guard$
      begin
        raise exception using errcode='55000',message='Job Board audit evidence is append-only';
      end;
      $guard$;`)
    this.addSql(`create trigger "da_job_board_audit_event_append_only_rows"
      before update or delete on "da_job_board_audit_event"
      for each row execute function "da_job_board_audit_event_reject_mutation"();`)
    this.addSql(`create trigger "da_job_board_audit_event_append_only_truncate"
      before truncate on "da_job_board_audit_event"
      for each statement execute function "da_job_board_audit_event_reject_mutation"();`)

    this.addSql(`create table if not exists "da_job_board_audit_outbox" (
      "id" text not null,
      "source_audit_event_id" text not null,
      "source_module" text not null default 'dogruadres-job-board' check("source_module"='dogruadres-job-board'),
      "envelope_version" integer not null default 1 check("envelope_version"=1),
      "envelope" jsonb not null,
      "status" text not null default 'pending' check("status" in ('pending','delivered','quarantined')),
      "attempt_count" integer not null default 0 check("attempt_count" between 0 and 5),
      "next_attempt_at" timestamptz,
      "lease_token" text,
      "lease_expires_at" timestamptz,
      "delivered_at" timestamptz,
      "last_error_code" text check("last_error_code" in (
        'SOURCE_INVALID','ENVELOPE_INVALID','INDEX_CONFLICT','INDEX_UNAVAILABLE',
        'ATTEMPTS_EXHAUSTED','RECONCILIATION_DEFERRED'
      )),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_job_board_audit_outbox_pkey" primary key("id"),
      constraint "da_job_board_audit_outbox_source_fk" foreign key("source_audit_event_id")
        references "da_job_board_audit_event"("id") on update cascade
    );`)
    this.addSql(`create unique index if not exists "IDX_da_job_board_outbox_source_unique"
      on "da_job_board_audit_outbox"("source_module","source_audit_event_id");`)
    this.addSql(`create index if not exists "IDX_da_job_board_outbox_delivery_due"
      on "da_job_board_audit_outbox"("status","next_attempt_at","lease_expires_at","created_at","id")
      where deleted_at is null;`)
    this.addSql(`create function "da_job_board_audit_outbox_reject_delete"() returns trigger
      language plpgsql as $guard$
      begin
        raise exception using errcode='55000',message='Job Board audit outbox evidence cannot be deleted';
      end;
      $guard$;`)
    this.addSql(`create trigger "da_job_board_audit_outbox_no_delete"
      before delete on "da_job_board_audit_outbox"
      for each row execute function "da_job_board_audit_outbox_reject_delete"();`)
    this.addSql(`create trigger "da_job_board_audit_outbox_no_truncate"
      before truncate on "da_job_board_audit_outbox"
      for each statement execute function "da_job_board_audit_outbox_reject_delete"();`)
  }

  override async down(): Promise<void> {
    throw new Error("Job Board audit evidence is append-only; preserve source and outbox tables")
  }
}
