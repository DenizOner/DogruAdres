import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * Submitted candidate snapshots are immutable once written. #589 has not yet
 * defined or implemented retention/erasure policy, so this migration does
 * not invent a bypass. A future approved #589 implementation must introduce
 * a narrowly scoped SECURITY DEFINER procedure which authenticates the
 * central Access decision, binds approval to each exact row and records
 * append-only audit-source/outbox evidence in the same transaction. Caller-
 * set GUCs, soft-delete flags, direct module DML, trigger disabling and
 * session_replication_role are not authorized exceptions.
 */
export class Migration20261228120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create or replace function "da_job_candidate_snapshot_reject_mutation"()
      returns trigger language plpgsql as $guard$
      begin
        raise exception using errcode='55000',
          message='DA-JOB candidate snapshots are immutable; use only the approved #589 retention/erasure procedure';
      end;
      $guard$;`)

    this.addSql(`comment on function "da_job_candidate_snapshot_reject_mutation"() is
      'No retention bypass is enabled. A future approved #589 exception must use a narrowly scoped SECURITY DEFINER procedure, authenticate the central Access decision, bind approval to each exact row and write append-only audit source/outbox evidence in the same transaction. Never use caller-set GUC, soft deletion, direct DML, trigger disabling or session_replication_role.';`)

    this.addSql(`drop trigger if exists "da_job_candidate_profile_version_immutable_rows" on "da_job_candidate_profile_version";`)
    this.addSql(`create trigger "da_job_candidate_profile_version_immutable_rows"
      before update or delete on "da_job_candidate_profile_version"
      for each row execute function "da_job_candidate_snapshot_reject_mutation"();`)
    this.addSql(`drop trigger if exists "da_job_candidate_profile_version_immutable_truncate" on "da_job_candidate_profile_version";`)
    this.addSql(`create trigger "da_job_candidate_profile_version_immutable_truncate"
      before truncate on "da_job_candidate_profile_version"
      for each statement execute function "da_job_candidate_snapshot_reject_mutation"();`)

    this.addSql(`drop trigger if exists "da_job_candidate_employment_immutable_rows" on "da_job_candidate_employment";`)
    this.addSql(`create trigger "da_job_candidate_employment_immutable_rows"
      before update or delete on "da_job_candidate_employment"
      for each row execute function "da_job_candidate_snapshot_reject_mutation"();`)
    this.addSql(`drop trigger if exists "da_job_candidate_employment_immutable_truncate" on "da_job_candidate_employment";`)
    this.addSql(`create trigger "da_job_candidate_employment_immutable_truncate"
      before truncate on "da_job_candidate_employment"
      for each statement execute function "da_job_candidate_snapshot_reject_mutation"();`)
  }

  override async down(): Promise<void> {
    throw new Error("DA-JOB candidate snapshot immutability requires the approved #589 retention/erasure procedure before removal")
  }
}
