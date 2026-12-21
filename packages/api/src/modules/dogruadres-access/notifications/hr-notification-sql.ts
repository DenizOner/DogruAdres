/**
 * HR receipt SQL fragments consumed by PersonalNotifications.
 * Executed verbatim by hr-notifications.pg16.test.ts against the
 * task-owned disposable PostgreSQL 16 service.
 */
export const HR_NOTIFICATION_LIST_UNION_SQL = String.raw`      union all
      select r.id,r.created_at,r.read_at,
        coalesce(a.action,r.event_action) as action,
        null as permission_mode,
        case when r.event_action='employment_period.closed'
          and a.changed_fields->>'membership_termination' in ('completed','already-revoked')
          then null else o.name end as organization_name
      from da_hr_notification_receipt r
      left join da_hr_audit_event a on a.id=r.hr_audit_event_id and a.deleted_at is null
      left join da_organization o on o.id=r.organization_id and o.deleted_at is null
      where r.person_id=? and r.deleted_at is null
        and r.event_action in ('employee.person_linked','employment_period.opened','employment_period.closed','leave.requested','leave.approved','leave.rejected','leave.cancelled','document.created','document.version_added','document.expiring')
        and not exists(select 1 from da_person_notification_preference pref
          where pref.person_id=r.person_id
            and (pref.preferences->'organization_membership'->>'platform')::boolean=false)
        and (
          ((?<>'' and r.organization_id=?) and o.status='active' and o.deleted_at is null
           and exists(select 1 from da_organization_membership m
             where m.person_id=r.person_id and m.organization_id=r.organization_id
               and m.status='active' and m.revoked_at is null and m.deleted_at is null)
           and (r.hr_audit_event_id is null
             or exists(select 1 from da_hr_audit_outbox x
               where x.source_audit_event_id=a.id and x.deleted_at is null)))
          or (r.event_action='employment_period.closed'
           and a.changed_fields->>'membership_termination' in ('completed','already-revoked')
           and exists(select 1 from da_hr_audit_outbox x
             where x.source_audit_event_id=a.id and x.deleted_at is null))
        )`

export const HR_NOTIFICATION_READ_SQL = String.raw`select r.id,r.read_at
        from da_hr_notification_receipt r
        left join da_hr_audit_event a on a.id=r.hr_audit_event_id and a.deleted_at is null
        left join da_organization o on o.id=r.organization_id and o.deleted_at is null
        where r.id=? and r.person_id=? and r.deleted_at is null
          and r.event_action in ('employee.person_linked','employment_period.opened','employment_period.closed','leave.requested','leave.approved','leave.rejected','leave.cancelled','document.created','document.version_added','document.expiring')
          and not exists(select 1 from da_person_notification_preference pref
            where pref.person_id=r.person_id
              and (pref.preferences->'organization_membership'->>'platform')::boolean=false)
          and (
            ((?<>'' and r.organization_id=?) and o.status='active' and o.deleted_at is null
             and exists(select 1 from da_organization_membership m
               where m.person_id=r.person_id and m.organization_id=r.organization_id
                 and m.status='active' and m.revoked_at is null and m.deleted_at is null)
             and (r.hr_audit_event_id is null
               or exists(select 1 from da_hr_audit_outbox x
                 where x.source_audit_event_id=a.id and x.deleted_at is null)))
            or (r.event_action='employment_period.closed'
             and a.changed_fields->>'membership_termination' in ('completed','already-revoked')
             and exists(select 1 from da_hr_audit_outbox x
               where x.source_audit_event_id=a.id and x.deleted_at is null))
          )
        for update of r`
