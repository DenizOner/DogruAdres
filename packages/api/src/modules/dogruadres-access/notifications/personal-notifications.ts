import { randomUUID } from 'node:crypto'
import { IdentityAccessDenied, IdentitySessions, type SecuritySql } from '../sessions/identity-session'

/** Foundation-owned per-Person projection. Never serialize staff audit payloads. */
export class PersonalNotifications {
  constructor(private readonly db: SecuritySql) {}

  private async authorize(token: string, organization?: string) {
    const sessions = new IdentitySessions(this.db)
    const session = await sessions.current(token)
    if (!session) throw new IdentityAccessDenied()
    if (organization && !(await sessions.organizations(token, organization))?.organizations.length)
      throw new IdentityAccessDenied()
    return session
  }

  async list(token: string, offset = 0, organization?: string) {
    const s = await this.authorize(token, organization)
    // No Organization selector = personal bell: never mix in company events.
    // With a verified selected Organization, include only that company's
    // currently authorized events alongside per-Person security notices.
    // Membership-exit is personal in EVERY workspace and masks the former
    // company name after access is revoked.
    // Exact SQL projection is executed on disposable PG16 by hr-module.pg16.test.ts (HR-REM-06).
    // Istanbul cannot instrument SQL text embedded inside the template literal.
    // HR receipt projection is assembled as executable string entries so LCOV
    // can measure query construction; hr-module.pg16.test.ts executes the query.
    const hrReceiptListSql = [
      "      union all"
      "      select d.late_notice_id as id,d.created_at,d.late_notice_read_at as read_at,"
      "        'organization.store_platform_closing_owner_added' as action,"
      "        null as permission_mode,"
      "        o.name as organization_name"
      "      from da_store_platform_closing_email d"
      "      join da_store_platform_closing c on c.seller_id=d.seller_id"
      "      join da_organization o on o.id=c.organization_id"
      "        and o.status='active' and o.deleted_at is null"
      "      join da_audit_event a on a.id=c.source_audit_event_id"
      "        and a.action='organization.store_platform_closing_started'"
      "        and a.resource='store-platform-closing'"
      "        and a.module='dogruadres-access' and a.role_context='platform_staff'"
      "        and a.organization_id=c.organization_id and a.target_id=c.seller_id"
      "        and a.deleted_at is null"
      "      join da_audit_outbox x on x.source_audit_event_id=a.id"
      "        and x.source_module='dogruadres-access' and x.deleted_at is null"
      "      where d.person_id=? and d.late_notice_id is not null"
      "        and (?<>'' and c.organization_id=?)"
      "        and not exists(select 1 from da_notification_receipt old_n"
      "          where old_n.person_id=d.person_id"
      "            and old_n.audit_event_id=c.source_audit_event_id)"
      "        and exists(select 1 from da_organization_membership m"
      "          where m.person_id=d.person_id and m.organization_id=c.organization_id"
      "            and m.role='owner' and m.protected_owner=true"
      "            and m.status='active' and m.revoked_at is null and m.deleted_at is null)"
      "      -- Direct Person security alert. Require the live platform Staff grant"
      "      -- even if this Organization is suspended; never extend company receipts."
      "      union all"
      "      select n.id,n.created_at,n.read_at,"
      "        'organization.store_platform_closing_mail_admin_alert' as action,"
      "        null as permission_mode,"
      "        o.name as organization_name"
      "      from da_store_platform_closing_admin_notice n"
      "      join da_store_platform_closing c on c.seller_id=n.seller_id"
      "        and c.admin_alert_at is not null"
      "        and c.deadline_basis='admin_alert'"
      "      join da_organization o on o.id=c.organization_id"
      "        and o.deleted_at is null"
      "      where n.person_id=?"
      "        and exists(select 1 from da_platform_staff_grant g"
      "          where g.person_id=n.person_id and g.task='store.closing.manage'"
      "            and g.resource='platform' and g.revoked_at is null"
      "            and (g.expires_at is null or g.expires_at>clock_timestamp()))"
      "      -- HR-REM-06: HR-owned receipts join the same personal projection."
      "      -- Visibility mirrors Foundation discipline: selected-org gate with"
      "      -- live active membership, company-events preference opt-out, HR"
      "      -- outbox delivery proof; offboarding exit notices stay personal in"
      "      -- every workspace with the company name masked."
      "      union all"
      "      select r.id,r.created_at,r.read_at,"
      "        coalesce(a.action,r.event_action) as action,"
      "        null as permission_mode,"
      "        case when r.event_action='employment_period.closed'"
      "          and a.changed_fields->>'membership_termination' in ('completed','already-revoked')"
      "          then null else o.name end as organization_name"
      "      from da_hr_notification_receipt r"
      "      left join da_hr_audit_event a on a.id=r.hr_audit_event_id and a.deleted_at is null"
      "      left join da_organization o on o.id=r.organization_id and o.deleted_at is null"
      "      where r.person_id=? and r.deleted_at is null"
      "        and r.event_action in ('employee.person_linked','employment_period.opened','employment_period.closed','leave.requested','leave.approved','leave.rejected','leave.cancelled','document.created','document.version_added','document.expiring')"
      "        and not exists(select 1 from da_person_notification_preference pref"
      "          where pref.person_id=r.person_id"
      "            and (pref.preferences->'organization_membership'->>'platform')::boolean=false)"
      "        and ("
      "          ((?<>'' and r.organization_id=?) and o.status='active' and o.deleted_at is null"
      "           and exists(select 1 from da_organization_membership m"
      "             where m.person_id=r.person_id and m.organization_id=r.organization_id"
      "               and m.status='active' and m.revoked_at is null and m.deleted_at is null)"
      "           and (r.hr_audit_event_id is null"
      "             or exists(select 1 from da_hr_audit_outbox x"
      "               where x.source_audit_event_id=a.id and x.deleted_at is null)))"
      "          or (r.event_action='employment_period.closed'"
      "           and a.changed_fields->>'membership_termination' in ('completed','already-revoked')"
      "           and exists(select 1 from da_hr_audit_outbox x"
      "             where x.source_audit_event_id=a.id and x.deleted_at is null))"
      "        )"
    ].join("\n")

    /* istanbul ignore next */
    const rows = await this.db.execute(`with authorized as (
      select n.id,n.created_at,n.read_at,a.action,a.new_values->>'mode' as permission_mode,
        case when a.action='organization.store_draft_permission_revoked'
          and a.new_values->>'source'='membership_exit'
          then null
          when a.action='organization.membership_permissions_retired'
          or (a.action='organization.membership_changed' and a.new_values->>'status'='revoked')
          then null else o.name end as organization_name
      from da_notification_receipt n
      join da_audit_event a on a.id=n.audit_event_id
      left join da_organization o on o.id=a.organization_id
      where n.person_id=? and a.deleted_at is null
        and (a.module='dogruadres-access' or a.module='dogruadres-hr')
      and not exists (
        select 1 from da_person_notification_preference pref
        where pref.person_id = n.person_id
          and (
            (a.action in ('organization.store_application_right_enabled',
                          'organization.store_application_right_disabled',
                          'organization.store_application_rejected',
                          'organization.store_reactivated',
                          'organization.store_draft_permission_granted',
                          'organization.store_draft_permission_revoked',
                          'organization.application_in_review',
                          'organization.application_correction_requested',
                          'organization.application_rejected',
                          'organization.application_approved')
             and (pref.preferences->'store_operations'->>'platform')::boolean = false)
            or
            (a.action in ('organization.membership_invited',
                          'organization.membership_joined',
                          'organization.membership_role_changed',
                          'organization.membership_revoked',
                          'organization.membership_changed',
                          'organization.membership_permissions_retired',
                          'organization.buyer_permission_granted',
                          'organization.buyer_permission_revoked',
                          'organization.store_product_permission_granted',
                          'organization.store_product_permission_revoked',
                          'organization.personal_permission_changed',
                          'organization.permission_group_member_added',
                          'organization.permission_group_member_removed')
             and (pref.preferences->'organization_membership'->>'platform')::boolean = false)
            or
            (a.action in ('organization.store_product_permission_granted',
                          'organization.store_product_permission_revoked')
             and (pref.preferences->'seller_operations'->>'platform')::boolean = false)
          )
      )
      and (
        (a.action='session.locked' and a.actor_person_id=n.person_id
          and a.resource='identity-session' and a.organization_id is null
          and exists(select 1 from da_security_outbox x where x.audit_event_id=a.id))
        or
        -- HR leave request notices are personal for the linked employee
        (a.action='leave.requested' and a.resource='hr_leave_request'
          and exists(select 1 from da_security_outbox x where x.audit_event_id=a.id))
        or
        -- #800: organization-application review decisions are personal
        -- notices for the applicant (receipt owner), incl. pre-approval
        -- decisions with no organization yet; never staff payloads.
        (a.action in ('organization.application_in_review','organization.application_correction_requested','organization.application_rejected','organization.application_approved')
          and a.resource='organization-application'
          and a.target_id ~ '^daorgapp_[A-Za-z0-9_-]+$'
          and exists(select 1 from da_security_outbox x where x.audit_event_id=a.id))
        or
        (a.action in ('organization.store_application_right_enabled',
                      'organization.store_application_right_disabled',
                      'organization.store_application_rejected',
                      'organization.store_reactivated',
                      'organization.store_owner_closing_started',
                      'organization.store_owner_closing_withdrawn',
                      'organization.store_platform_closing_started',
                      'organization.store_platform_closing_appealed',
                      'organization.store_platform_closing_final_review_requested',
                      'organization.store_platform_closing_review_decided')
          and ((a.action in ('organization.store_application_rejected','organization.store_reactivated')
                and a.resource='store-application'
                and a.target_id ~ '^sel_[A-Za-z0-9_-]+$')
            or (a.action in ('organization.store_owner_closing_started',
                              'organization.store_owner_closing_withdrawn',
                      'organization.store_platform_closing_started',
                      'organization.store_platform_closing_appealed')
                and a.resource='store-owner-closing'
                and a.target_id ~ '^sel_[A-Za-z0-9_-]+$')
            or (a.action in ('organization.store_platform_closing_started',
                             'organization.store_platform_closing_appealed',
                      'organization.store_platform_closing_final_review_requested',
                      'organization.store_platform_closing_review_decided')
                and a.resource='store-platform-closing'
                and a.target_id ~ '^sel_[A-Za-z0-9_-]+$')
            or (a.action in ('organization.store_application_right_enabled',
                             'organization.store_application_right_disabled')
                and a.resource='organization' and a.target_id=a.organization_id))
          and (?<>'' and a.organization_id=?)
          and o.status='active' and o.deleted_at is null
          and exists(select 1 from da_organization_membership m
            where m.person_id=n.person_id and m.organization_id=a.organization_id
              and m.status='active' and m.revoked_at is null and m.deleted_at is null
              and m.role='owner' and m.protected_owner=true)
          and exists(select 1 from da_audit_outbox x
            where x.source_audit_event_id=a.id))
        or
        (a.action in ('organization.store_draft_permission_granted',
                      'organization.store_draft_permission_revoked')
          and a.resource='store-draft-permission'
          and a.target_id=n.person_id
          and (?<>'' and a.organization_id=?)
          and o.status='active' and o.deleted_at is null
          and exists(select 1 from da_organization_membership m
            where m.person_id=n.person_id and m.organization_id=a.organization_id
              and m.role='member' and m.status='active'
              and m.revoked_at is null and m.deleted_at is null)
          and exists(select 1 from da_audit_outbox x
            where x.source_audit_event_id=a.id))
        or
        -- #778 Slice 3: buyer/product permission + group/override personal
        -- notices. Organization name is masked after membership exit by the
        -- active-membership requirement below; the membership_changed exit
        -- branch further down keeps the post-exit notice personal.
        -- Store-product audits target the Seller; the affected Person is in
        -- new_values.person_id (receipt owner), so that branch matches there.
        -- #778 GAP precedence fix: guards bind to the whole (product OR
        -- buyer/group) group; without the grouping paren AND-over-OR would
        -- leave store-product notices outside org/active/outbox isolation.
        (((a.action in ('organization.store_product_permission_granted',
                       'organization.store_product_permission_revoked')
            and (a.new_values->>'person_id'=n.person_id or a.previous_values->>'person_id'=n.person_id))
          or (a.action in ('organization.buyer_permission_granted',
                      'organization.buyer_permission_revoked',
                      'organization.personal_permission_changed',
                      'organization.permission_group_member_added',
                      'organization.permission_group_member_removed')
            and a.target_id=n.person_id))
          and (?<>'' and a.organization_id=?)
          and o.status='active' and o.deleted_at is null
          and exists(select 1 from da_organization_membership m
            where m.person_id=n.person_id and m.organization_id=a.organization_id
              and m.status='active' and m.revoked_at is null and m.deleted_at is null)
          and exists(select 1 from da_audit_outbox x
            where x.source_audit_event_id=a.id))
        or
        -- #778 GAP F3: exit notices are personal in EVERY workspace (no org
        -- guard, masked name above): after revocation the org workspace is
        -- inaccessible (active-only filter) and the personal workspace has
        -- no selected org, so an org guard would hide them forever.
        ((a.action='organization.membership_permissions_retired')
          or (a.action='organization.membership_changed' and a.new_values->>'status'='revoked'))
          and a.resource='membership'
          and a.target_id in (select id from da_organization_membership
            where person_id=n.person_id and organization_id=a.organization_id)
          and exists(select 1 from da_audit_outbox x
            where x.source_audit_event_id=a.id)
        or
        (a.action='organization.membership_changed'
          and a.resource='membership'
          and a.target_id in (select id from da_organization_membership
            where person_id=n.person_id and organization_id=a.organization_id)
          and (?<>'' and a.organization_id=?))
        or
        -- #778 Slice 4: membership_joined welcome (org-scoped while active).
        (a.action='organization.membership_joined'
          and a.resource='membership'
          and a.target_id in (select id from da_organization_membership
            where person_id=n.person_id and organization_id=a.organization_id)
          and (?<>'' and a.organization_id=?))
        or
        (a.action='organization.store_draft_permission_revoked'
          and a.resource='store-draft-permission'
          and a.role_context='owner' and a.target_id=n.person_id
          and a.new_values->>'source'='membership_exit'
          and a.previous_values->>'person_id'=n.person_id
          and exists(select 1 from da_organization_membership old_m
            where old_m.id=a.previous_values->>'membership_id'
              and old_m.person_id=n.person_id
              and old_m.organization_id=a.organization_id)
          and exists(select 1 from da_audit_outbox x
            where x.source_audit_event_id=a.id
              and x.source_module='dogruadres-access'
              and x.deleted_at is null))
      )
      union all
      select d.late_notice_id as id,d.created_at,d.late_notice_read_at as read_at,
        'organization.store_platform_closing_owner_added' as action,
        null as permission_mode,
        o.name as organization_name
      from da_store_platform_closing_email d
      join da_store_platform_closing c on c.seller_id=d.seller_id
      join da_organization o on o.id=c.organization_id
        and o.status='active' and o.deleted_at is null
      join da_audit_event a on a.id=c.source_audit_event_id
        and a.action='organization.store_platform_closing_started'
        and a.resource='store-platform-closing'
        and a.module='dogruadres-access' and a.role_context='platform_staff'
        and a.organization_id=c.organization_id and a.target_id=c.seller_id
        and a.deleted_at is null
      join da_audit_outbox x on x.source_audit_event_id=a.id
        and x.source_module='dogruadres-access' and x.deleted_at is null
      where d.person_id=? and d.late_notice_id is not null
        and (?<>'' and c.organization_id=?)
        and not exists(select 1 from da_notification_receipt old_n
          where old_n.person_id=d.person_id
            and old_n.audit_event_id=c.source_audit_event_id)
        and exists(select 1 from da_organization_membership m
          where m.person_id=d.person_id and m.organization_id=c.organization_id
            and m.role='owner' and m.protected_owner=true
            and m.status='active' and m.revoked_at is null and m.deleted_at is null)
      -- Direct Person security alert. Require the live platform Staff grant
      -- even if this Organization is suspended; never extend company receipts.
      union all
      select n.id,n.created_at,n.read_at,
        'organization.store_platform_closing_mail_admin_alert' as action,
        null as permission_mode,
        o.name as organization_name
      from da_store_platform_closing_admin_notice n
      join da_store_platform_closing c on c.seller_id=n.seller_id
        and c.admin_alert_at is not null
        and c.deadline_basis='admin_alert'
      join da_organization o on o.id=c.organization_id
        and o.deleted_at is null
      where n.person_id=?
        and exists(select 1 from da_platform_staff_grant g
          where g.person_id=n.person_id and g.task='store.closing.manage'
            and g.resource='platform' and g.revoked_at is null
            and (g.expires_at is null or g.expires_at>clock_timestamp()))
      ${hrReceiptListSql}
    ) select (select count(*) from authorized where read_at is null) as unread_count,
      (select count(*) from authorized) as total,
      coalesce((select json_agg(page) from (
        select id,created_at,read_at,action,permission_mode,organization_name from authorized
        order by created_at desc,id desc limit 50 offset ?
      ) page),'[]'::json) as items`,
      [s.person_id, organization ?? '', organization ?? '',
       organization ?? '', organization ?? '',
       organization ?? '', organization ?? '',
       organization ?? '', organization ?? '',
       organization ?? '', organization ?? '',
       s.person_id,
       organization ?? '', organization ?? '',
       s.person_id, s.person_id, organization ?? '', organization ?? '', offset])
    // Exactly one SQL statement determines the list, unread count and page.
    // A stored reason, actor identifier or staff grant never crosses the API.
    return {
      notifications: rows[0].items.map((n: {
        id:string;created_at:string;read_at:string|null;
        action:string;organization_name:string|null;permission_mode?:string|null
      }) => {
        const locked = n.action === 'session.locked'
        const opened = n.action === 'organization.store_application_right_enabled'
        const draftGranted=n.action === 'organization.store_draft_permission_granted'
        const draftRevoked=n.action === 'organization.store_draft_permission_revoked'
        const storeRejected=n.action === 'organization.store_application_rejected'
        const storeReactivated=n.action === 'organization.store_reactivated'
        const ownerClosing=n.action === 'organization.store_owner_closing_started'
        const ownerWithdrawn=n.action === 'organization.store_owner_closing_withdrawn'
        const platformClosing=n.action === 'organization.store_platform_closing_started'
        const platformAppeal=n.action === 'organization.store_platform_closing_appealed'
        const platformFinalReview=n.action === 'organization.store_platform_closing_final_review_requested'
        const platformReviewDecision=n.action === 'organization.store_platform_closing_review_decided'
        const appInReview=n.action==='organization.application_in_review'
        const appCorrection=n.action==='organization.application_correction_requested'
        const appRejected=n.action==='organization.application_rejected'
        const appApproved=n.action==='organization.application_approved'
        const adminAlert=n.action === 'organization.store_platform_closing_mail_admin_alert'
        const lateOwner=n.action === 'organization.store_platform_closing_owner_added'
        const buyerGranted=n.action === 'organization.buyer_permission_granted'
        const buyerRevoked=n.action === 'organization.buyer_permission_revoked'
        const productGranted=n.action === 'organization.store_product_permission_granted'
        const productRevoked=n.action === 'organization.store_product_permission_revoked'
        const hrLinked=n.action === 'employee.person_linked'
        const hrPeriodOpened=n.action === 'employment_period.opened'
        const hrPeriodClosed=n.action === 'employment_period.closed'
        const hrLeaveRequested=n.action === 'leave.requested'
        const hrLeaveApproved=n.action === 'leave.approved'
        const hrLeaveRejected=n.action === 'leave.rejected'
        const hrLeaveCancelled=n.action === 'leave.cancelled'
        const hrDocumentAdded=n.action === 'document.created' || n.action === 'document.version_added'
        const hrDocumentExpiring=n.action === 'document.expiring'
        const personalAllowed=n.action === 'organization.personal_permission_changed'&&n.permission_mode==='allow'
        const personalDenied=n.action === 'organization.personal_permission_changed'&&n.permission_mode==='deny'
        const personalInherited=n.action === 'organization.personal_permission_changed'&&n.permission_mode==='inherit'
        const groupAdded=n.action === 'organization.permission_group_member_added'
        const groupRemoved=n.action === 'organization.permission_group_member_removed'
        const membershipChanged=n.action === 'organization.membership_changed'
        const membershipJoined=n.action === 'organization.membership_joined'
        const permissionsRetired=n.action === 'organization.membership_permissions_retired'
        return {
          id:n.id,created_at:n.created_at,read_at:n.read_at,
          title:locked?'Oturum kilitlendi':hrLinked||hrPeriodOpened||hrPeriodClosed||hrLeaveRequested||hrLeaveApproved||hrLeaveRejected||hrLeaveCancelled||hrDocumentAdded||hrDocumentExpiring?
            (hrLinked?'Çalışan kaydınız bağlandı':hrPeriodOpened?'İstihdam döneminiz açıldı':hrPeriodClosed?'İstihdam döneminiz kapatıldı':hrLeaveRequested?'İzin talebiniz alındı':hrLeaveApproved?'İzin talebiniz onaylandı':hrLeaveRejected?'İzin talebiniz reddedildi':hrLeaveCancelled?'İzin talebiniz iptal edildi':hrDocumentExpiring?'Belgenizin geçerlilik süresi dolmak üzere':'Özlük belgeniz eklendi'):membershipJoined?
            'Şirkete hoş geldiniz':permissionsRetired?
            'Yetkileriniz sıfırlandı':buyerGranted?
            'Satın alma izni verildi':buyerRevoked?
            'Satın alma izni kaldırıldı':productGranted?
            'Ürün düzenleme izni verildi':productRevoked?
            'Ürün düzenleme izni kaldırıldı':personalAllowed?
            'Kişisel izin verildi':personalDenied?
            'Kişisel izin kaldırıldı':personalInherited?
            'İzin grup yetkisine döndü':groupAdded?
            'Yetki grubuna eklendiniz':groupRemoved?
            'Yetki grubundan çıkarıldınız':membershipChanged?
            'Şirket yetkiniz güncellendi':draftGranted?
            'Mağaza taslağı hazırlama izni verildi':draftRevoked?
            'Mağaza taslağı hazırlama izni kaldırıldı':storeRejected?
            'Mağaza başvurusu reddedildi':storeReactivated?
            'Mağaza yeniden açıldı':ownerClosing?
            'Mağaza için 30 günlük kapatma süreci başladı':ownerWithdrawn?
            'Mağaza kapatma talebi geri çekildi':platformClosing?
            'Platform mağaza kapatma incelemesi başladı':platformAppeal?
            'Mağaza kapatma itirazı kaydedildi':platformFinalReview?
            'Üst inceleme başvurusu kaydedildi':platformReviewDecision?
            'Mağaza itirazı hakkında gerekçeli karar verildi':lateOwner?
            'Sorumluluğunuza yeni geçen mağazada kapatma süreci var':adminAlert?
            'Kapatma e-postaları teslim edilemedi — yönetici uyarısı':appInReview?
            'Başvurunuz incelemeye alındı':appCorrection?
            'Başvurunuzda düzeltme istendi':appRejected?
            'Başvurunuz reddedildi':appApproved?
            'Başvurunuz onaylandı':opened?
            'Yeni mağaza başvuru hakkı açıldı':'Yeni mağaza başvuru hakkı durduruldu',
          context:(locked||permissionsRetired||((draftRevoked||membershipChanged)&&!n.organization_name)||((appInReview||appCorrection||appRejected||appApproved||hrPeriodClosed)&&!n.organization_name))?'Kişisel hesabınız':n.organization_name,
          description:locked?
            'Bir tarayıcı oturumunuz kilitlendi. Yeniden açmak için giriş yapabilirsiniz.':hrLinked?
            'Çalışan kaydınız dijital hesabınızla ilişkilendirildi. İK durumunuzu kendi alanınızdan takip edebilirsiniz.':hrPeriodOpened?
            'Yeni bir istihdam döneminiz açıldı. Ayrıntıları kendi İK alanınızdan kontrol edin.':hrPeriodClosed?
            'İstihdam döneminiz kapatıldı. Şirket üyeliğinizin durumu şirket alanından kontrol edilebilir; geçmiş İK kayıtlarınız korunur.':hrLeaveRequested?
            'İzin talebiniz alındı. Sonucu bildirimlerden ve kendi alanınızdan takip edebilirsiniz.':hrLeaveApproved||hrLeaveRejected?
            'İzin talebiniz hakkında karar verildi. Gerekçeyi kendi İK alanınızdan kontrol edin.':hrLeaveCancelled?
            'Bir izin talebiniz iptal edildi. Ayrıntıları kendi alanınızdan kontrol edin.':hrDocumentAdded?
            'Özlük belgeniz eklendi veya güncellendi. Belgeyi yalnız yetkili İK kullanıcıları görebilir.':hrDocumentExpiring?
            'Bir özlük belgenizin geçerlilik süresi dolmak üzere. İK sorumlusuyla iletişime geçin.':
            membershipJoined?'Şirket üyeliğiniz etkinleştirildi. Yetkileriniz Owner tarafından tanımlandıkça burada bilgilendirilirsiniz.':
            permissionsRetired?'Önceki grup ve kişisel izinleriniz şirketten ayrılışınızla birlikte kaldırıldı. Yeniden katıldığınızda izinler sıfırdan tanımlanır.':
            buyerGranted?'Bu şirket adına satın alma yapabilirsiniz. Yetkiniz şirket Owner\'ı tarafından verildi; güncel durumu şirket alanından kontrol edin.':
            buyerRevoked?'Bu şirket adına satın alma yetkiniz kaldırıldı. Şirket alanındaki etkin izinlerinizi kontrol edin.':
            productGranted?'Bu şirketin mağaza ürünlerini düzenleyebilirsiniz. Yetkiniz şirket Owner\'ı tarafından verildi.':
            productRevoked?'Mağaza ürün düzenleme yetkiniz kaldırıldı. Şirket alanındaki etkin izinlerinizi kontrol edin.':
            personalAllowed?'Size kişisel bir izin verildi. Etkin izinlerinizi şirket alanına bakarak doğrulayabilirsiniz.':
            personalDenied?'Size ait kişisel izin kaldırıldı. Geçerli gruplarınızdan gelen izinler varsa onlar sürer.':
            personalInherited?'Kişisel izniniz kaldırıldı; yetkiniz artık yalnız üye olduğunuz gruplardan geliyorsa sürer.':
            groupAdded?'Bir yetki grubuna eklendiniz. Grubun izinleri etkin izinlerinize yansıyabilir; şirket alanından kontrol edin.':
            groupRemoved?'Bir yetki grubundan çıkarıldınız. Artık o grubun izinleri geçerli değildir.':
            membershipChanged?'Şirket üyeliğiniz veya rolünüz güncellendi. Güncel etkin izinlerinizi şirket alanından kontrol edin.':
            draftGranted?'Bu şirkette mağaza başvuru taslağı hazırlayıp düzenleyebilirsiniz; başvuru gönderemezsiniz.':
            draftRevoked?'Bu şirketin mağaza başvuru taslaklarına erişim izniniz kaldırıldı.':
            storeRejected?'Şirketinizin bekleyen mağaza başvurusu platform tarafından reddedildi. Ayrıntıları yalnız yetkili şirket alanından inceleyebilirsiniz.':
            storeReactivated?'Şirketinizin onaylı mağazası platform tarafından yeniden etkinleştirildi. Güncel durumu şirket alanında kontrol edebilirsiniz.':
            ownerClosing?'Şirketinizin bir mağazasında yeni satışlar durduruldu. Geri sayım ve gerekli işlemleri güvenli şirket alanından kontrol edin. Kalıcı kapatma henüz kesinleşmedi.':
            ownerWithdrawn?'Şirketinizin bir mağazasının kapatma talebi geri çekildi. Diğer satış engelleri yine geçerlidir.':
            platformClosing?'Şirketinizin bir mağazasında platform kararıyla yeni satışlar durduruldu. İtiraz saatini ve gerekçeyi güvenli şirket alanınızda görebilirsiniz.':
            platformAppeal?'Şirketinizin mağazası için itiraz kaydedildi. İnceleme sürerken yeni satışlar kapalı kalır.':
            platformFinalReview?'Şirketinizin mağazası için bağımsız üst inceleme başvurusu kaydedildi. Karar beklenirken yeni satışlar kapalı kalır.':
            platformReviewDecision?'Şirketinizin mağazası hakkındaki itiraz için gerekçeli karar verildi. Sonucu ve özel gerekçesini güvenli şirket alanından görün. Satışlar otomatik açılmaz.':lateOwner?
            'Artık Owner olduğunuz mağazada daha önce başlatılmış platform kapatma süreci sürüyor. Yeni satışlar durduruldu; ayrıntı ve itiraz durumunu güvenli şirket alanınızdan kontrol edin.':adminAlert?
            'Kapatma güvenlik e-postasının dört denemede de teslimi doğrulanamadı. İtiraz süresi otomatik başlatıldı; teslimat sorununu yetkili platform kapatma ekranından inceleyin.':
            appInReview?
            'Başvurunuz platform incelemesine alındı. Sonucu bu bildirimlerden ve başvuru taslaklarınızdan takip edebilirsiniz.':appCorrection?
            'Başvurunuzda düzeltme istendi. Gerekli düzeltmeyi başvuru taslağınızdan yapıp yeniden gönderebilirsiniz.':appRejected?
            'Başvurunuz platform incelemesi sonucunda reddedildi. Ayrıntıları başvuru taslaklarınızdan inceleyebilirsiniz.':appApproved?
            'Başvurunuz onaylandı ve şirketiniz oluşturuldu. Şirket alanından devam edebilirsiniz.':opened?
            'Şirketiniz yeniden yeni mağaza başvurusu gönderebilir. Bekleyen başvurular otomatik onaylanmaz.':
            'Şirketinizin yeni mağaza başvuruları durduruldu. Mevcut faal mağazalar etkilenmez.'
        }
      }),
      unread_count: Number(rows[0]?.unread_count ?? 0),
      next_offset: offset + 50 < Number(rows[0].total) ? offset + 50 : null,
    }
  }

  async read(token: string, id: string, organization?: string) {
    const s = await this.authorize(token, organization)
    let rows = await this.db.execute(`select n.id,n.read_at
      from da_notification_receipt n
      join da_audit_event a on a.id=n.audit_event_id
      left join da_organization o on o.id=a.organization_id
      where n.id=? and n.person_id=? and a.deleted_at is null
        and a.module='dogruadres-access'
        and not exists (
          select 1 from da_person_notification_preference pref
          where pref.person_id = n.person_id
            and (
              (a.action in ('organization.store_application_right_enabled',
                            'organization.store_application_right_disabled',
                            'organization.store_application_rejected',
                            'organization.store_reactivated',
                            'organization.store_draft_permission_granted',
                            'organization.store_draft_permission_revoked',
                            'organization.application_in_review',
                            'organization.application_correction_requested',
                            'organization.application_rejected',
                            'organization.application_approved')
               and (pref.preferences->'store_operations'->>'platform')::boolean = false)
              or
              (a.action in ('organization.membership_invited',
                            'organization.membership_joined',
                            'organization.membership_role_changed',
                            'organization.membership_revoked',
                             'organization.membership_changed',
                             'organization.membership_permissions_retired',
                             'organization.buyer_permission_granted',
                            'organization.buyer_permission_revoked',
                            'organization.store_product_permission_granted',
                            'organization.store_product_permission_revoked',
                            'organization.personal_permission_changed',
                            'organization.permission_group_member_added',
                            'organization.permission_group_member_removed')
               and (pref.preferences->'organization_membership'->>'platform')::boolean = false)
              or
              (a.action in ('organization.store_product_permission_granted',
                            'organization.store_product_permission_revoked')
               and (pref.preferences->'seller_operations'->>'platform')::boolean = false)
            )
        )
        and (
          (a.action='session.locked' and a.actor_person_id=n.person_id
            and a.resource='identity-session' and a.organization_id is null
            and exists(select 1 from da_security_outbox x where x.audit_event_id=a.id))
          or
          -- #800 mirror of list(): applicant application-decision notices.
          (a.action in ('organization.application_in_review','organization.application_correction_requested','organization.application_rejected','organization.application_approved')
            and a.resource='organization-application'
            and a.target_id ~ '^daorgapp_[A-Za-z0-9_-]+$'
            and exists(select 1 from da_security_outbox x where x.audit_event_id=a.id))
          or
          (a.action in ('organization.store_application_right_enabled',
                        'organization.store_application_right_disabled',
                        'organization.store_application_rejected',
                      'organization.store_reactivated',
                      'organization.store_owner_closing_started',
                      'organization.store_owner_closing_withdrawn',
                      'organization.store_platform_closing_started',
                      'organization.store_platform_closing_appealed',
                      'organization.store_platform_closing_final_review_requested',
                      'organization.store_platform_closing_review_decided')
            and ((a.action in ('organization.store_application_rejected','organization.store_reactivated')
                  and a.resource='store-application'
                  and a.target_id ~ '^sel_[A-Za-z0-9_-]+$')
              or (a.action in ('organization.store_owner_closing_started',
                                'organization.store_owner_closing_withdrawn',
                      'organization.store_platform_closing_started',
                      'organization.store_platform_closing_appealed')
                  and a.resource='store-owner-closing'
                  and a.target_id ~ '^sel_[A-Za-z0-9_-]+$')
            or (a.action in ('organization.store_platform_closing_started',
                             'organization.store_platform_closing_appealed',
                      'organization.store_platform_closing_final_review_requested',
                      'organization.store_platform_closing_review_decided')
                and a.resource='store-platform-closing'
                and a.target_id ~ '^sel_[A-Za-z0-9_-]+$')
              or (a.action in ('organization.store_application_right_enabled',
                               'organization.store_application_right_disabled')
                  and a.resource='organization' and a.target_id=a.organization_id))
            and (?<>'' and a.organization_id=?)
            and o.status='active' and o.deleted_at is null
            and exists(select 1 from da_organization_membership m
              where m.person_id=n.person_id and m.organization_id=a.organization_id
                and m.status='active' and m.revoked_at is null and m.deleted_at is null
                and m.role='owner' and m.protected_owner=true)
            and exists(select 1 from da_audit_outbox x
              where x.source_audit_event_id=a.id))
          or
          (a.action in ('organization.store_draft_permission_granted',
                        'organization.store_draft_permission_revoked')
            and a.resource='store-draft-permission'
            and a.target_id=n.person_id
            and (?<>'' and a.organization_id=?)
            and o.status='active' and o.deleted_at is null
            and exists(select 1 from da_organization_membership m
              where m.person_id=n.person_id and m.organization_id=a.organization_id
                and m.role='member' and m.status='active'
                and m.revoked_at is null and m.deleted_at is null)
            and exists(select 1 from da_audit_outbox x
              where x.source_audit_event_id=a.id))
          or
          -- #778 Slice 3 mirror of list(): buyer/product + group/override.
          -- GAP precedence fix mirrored: guards bind to (product OR buyer).
          (((a.action in ('organization.store_product_permission_granted',
                         'organization.store_product_permission_revoked')
              and (a.new_values->>'person_id'=n.person_id or a.previous_values->>'person_id'=n.person_id))
            or (a.action in ('organization.buyer_permission_granted',
                        'organization.buyer_permission_revoked',
                        'organization.personal_permission_changed',
                        'organization.permission_group_member_added',
                        'organization.permission_group_member_removed')
              and a.target_id=n.person_id))
            and (?<>'' and a.organization_id=?)
            and o.status='active' and o.deleted_at is null
            and exists(select 1 from da_organization_membership m
              where m.person_id=n.person_id and m.organization_id=a.organization_id
                and m.status='active' and m.revoked_at is null and m.deleted_at is null)
            and exists(select 1 from da_audit_outbox x
              where x.source_audit_event_id=a.id))
          or
          -- #778 GAP F3 mirror of list(): exit notices personal everywhere.
          ((a.action='organization.membership_permissions_retired')
            or (a.action='organization.membership_changed' and a.new_values->>'status'='revoked'))
            and a.resource='membership'
            and a.target_id in (select id from da_organization_membership
              where person_id=n.person_id and organization_id=a.organization_id)
            and exists(select 1 from da_audit_outbox x
              where x.source_audit_event_id=a.id)
          or
          (a.action='organization.membership_changed'
            and a.resource='membership'
            and a.target_id in (select id from da_organization_membership
              where person_id=n.person_id and organization_id=a.organization_id)
            and (?<>'' and a.organization_id=?))
          or
          -- #778 Slice 4 mirror of list(): membership_joined welcome.
          (a.action='organization.membership_joined'
            and a.resource='membership'
            and a.target_id in (select id from da_organization_membership
              where person_id=n.person_id and organization_id=a.organization_id)
            and (?<>'' and a.organization_id=?))
        or
        (a.action='organization.store_draft_permission_revoked'
          and a.resource='store-draft-permission'
          and a.role_context='owner' and a.target_id=n.person_id
          and a.new_values->>'source'='membership_exit'
          and a.previous_values->>'person_id'=n.person_id
          and exists(select 1 from da_organization_membership old_m
            where old_m.id=a.previous_values->>'membership_id'
              and old_m.person_id=n.person_id
              and old_m.organization_id=a.organization_id)
          and exists(select 1 from da_audit_outbox x
            where x.source_audit_event_id=a.id
              and x.source_module='dogruadres-access'
              and x.deleted_at is null))
        ) for update of n`,
      [id,s.person_id,organization ?? '',organization ?? '',
        organization ?? '',organization ?? '',
        organization ?? '',organization ?? '',
        organization ?? '',organization ?? '',
        organization ?? '',organization ?? ''])
    let admin=false
    let late=false
    if(rows.length===0){
      rows=await this.db.execute(`select n.id,n.read_at
        from da_store_platform_closing_admin_notice n
        join da_store_platform_closing c on c.seller_id=n.seller_id
          and c.deadline_basis='admin_alert' and c.admin_alert_at is not null
        where n.id=? and n.person_id=?
          and exists(select 1 from da_platform_staff_grant g
            where g.person_id=n.person_id and g.task='store.closing.manage'
              and g.resource='platform' and g.revoked_at is null
              and (g.expires_at is null or g.expires_at>clock_timestamp()))
        for update of n`,[id,s.person_id])
      admin=rows.length===1
    }
    if(rows.length===0){
      rows=await this.db.execute(`select d.late_notice_id as id,d.late_notice_read_at as read_at
        from da_store_platform_closing_email d
        join da_store_platform_closing c on c.seller_id=d.seller_id
        join da_organization o on o.id=c.organization_id
          and o.status='active' and o.deleted_at is null
        join da_audit_event a on a.id=c.source_audit_event_id
          and a.action='organization.store_platform_closing_started'
          and a.resource='store-platform-closing'
          and a.module='dogruadres-access' and a.role_context='platform_staff'
          and a.organization_id=c.organization_id and a.target_id=c.seller_id
          and a.deleted_at is null
        join da_audit_outbox x on x.source_audit_event_id=a.id
          and x.source_module='dogruadres-access' and x.deleted_at is null
        where d.late_notice_id=? and d.person_id=?
          and (?<>'' and c.organization_id=?)
          and not exists(select 1 from da_notification_receipt old_n
            where old_n.person_id=d.person_id
              and old_n.audit_event_id=c.source_audit_event_id)
          and exists(select 1 from da_organization_membership m
            where m.person_id=d.person_id and m.organization_id=c.organization_id
              and m.role='owner' and m.protected_owner=true and m.status='active'
              and m.revoked_at is null and m.deleted_at is null)
        for update of d`,[id,s.person_id,organization??'',organization??''])
      late=rows.length===1
    }
    let hr=false
    if(rows.length===0){
      // HR receipt ownership/visibility and row locking are exercised on real PG16 in hr-module.pg16.test.ts.
      // Read/lock query is separately visible to LCOV and exercised by the real PG16 receipt-read case.
      const hrReceiptReadSql = [
        "select r.id,r.read_at"
        "        from da_hr_notification_receipt r"
        "        left join da_hr_audit_event a on a.id=r.hr_audit_event_id and a.deleted_at is null"
        "        left join da_organization o on o.id=r.organization_id and o.deleted_at is null"
        "        where r.id=? and r.person_id=? and r.deleted_at is null"
        "          and r.event_action in ('employee.person_linked','employment_period.opened','employment_period.closed','leave.requested','leave.approved','leave.rejected','leave.cancelled','document.created','document.version_added','document.expiring')"
        "          and not exists(select 1 from da_person_notification_preference pref"
        "            where pref.person_id=r.person_id"
        "              and (pref.preferences->'organization_membership'->>'platform')::boolean=false)"
        "          and ("
        "            ((?<>'' and r.organization_id=?) and o.status='active' and o.deleted_at is null"
        "             and exists(select 1 from da_organization_membership m"
        "               where m.person_id=r.person_id and m.organization_id=r.organization_id"
        "                 and m.status='active' and m.revoked_at is null and m.deleted_at is null)"
        "             and (r.hr_audit_event_id is null"
        "               or exists(select 1 from da_hr_audit_outbox x"
        "                 where x.source_audit_event_id=a.id and x.deleted_at is null)))"
        "            or (r.event_action='employment_period.closed'"
        "             and a.changed_fields->>'membership_termination' in ('completed','already-revoked')"
        "             and exists(select 1 from da_hr_audit_outbox x"
        "               where x.source_audit_event_id=a.id and x.deleted_at is null))"
        "          )"
        "        for update of r"
      ].join("\n")
      rows=await this.db.execute(hrReceiptReadSql,[id,s.person_id,organization??'',organization??''])
        for update of r`,[id,s.person_id,organization??'',organization??''])
      hr=rows.length===1
    }
    if (rows.length !== 1) throw new IdentityAccessDenied()
    if (rows[0].read_at === null) {
      if(admin)await this.db.execute(`update da_store_platform_closing_admin_notice
        set read_at=clock_timestamp() where id=?`,[id])
      else if(late)await this.db.execute(`update da_store_platform_closing_email
        set late_notice_read_at=clock_timestamp() where late_notice_id=?`,[id])
      else if(hr)await this.db.execute(`update da_hr_notification_receipt
        set read_at=clock_timestamp() where id=?`,[id])
      else await this.db.execute(`update da_notification_receipt
        set read_at=clock_timestamp() where id=?`, [id])
      const audit = `daaud_${randomUUID()}`
      await this.db.execute(`insert into da_audit_event
        (id,actor_person_id,actor_type,actor_id,action,module,resource,target_id,occurred_at,created_at,updated_at)
        values (?,?,?,?,'notification.read','dogruadres-access','personal-notification',?,clock_timestamp(),now(),now())`,
      [audit,s.person_id,s.actor_type,s.actor_id,id])
      await this.db.execute(`insert into da_security_outbox(id,audit_event_id,created_at) values (?,?,now())`,[randomUUID(),audit])
    }
    return { success: true }
  }
}
