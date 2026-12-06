export const authorizedTransferredOldNameHoldExclusion = `
        and not exists(select 1 from da_store_name_transfer t
          join seller source_s on source_s.id=t.source_seller_id
            and source_s.deleted_at is null and source_s.approved_at is not null
            and source_s.status in ('open','suspended')
            and encode(sha256(convert_to(lower(regexp_replace(
              btrim(normalize(source_s.name,NFKC)),'[[:space:]]+',' ','g')),
              'UTF8')),'hex')<>t.name_hash
            and lower(source_s.handle)<>lower(t.old_handle)
          join da_audit_event e on e.id=t.source_audit_event_id
            and e.deleted_at is null and e.module='dogruadres-access'
            and e.action='organization.store_name_right_assigned'
            and e.organization_id=t.source_organization_id
            and e.target_id=t.source_seller_id
            and e.new_values->>'transfer_id'=t.id
            and e.new_values->>'target_seller_id'=t.target_seller_id
          join da_audit_outbox x on x.source_audit_event_id=e.id
            and x.source_module='dogruadres-access' and x.deleted_at is null
          where h.status='approved' and h.seller_id=t.source_seller_id
            and h.old_name=t.old_name and h.old_handle=t.old_handle
            and t.status='assigned' and t.target_seller_id=?
            and t.target_organization_id=? and t.name_hash=? and t.old_handle=?)
`
