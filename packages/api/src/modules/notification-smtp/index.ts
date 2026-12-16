import { AbstractNotificationProviderService, ModuleProvider, Modules } from "@medusajs/framework/utils"
import type {
  ProviderSendNotificationDTO,
  ProviderSendNotificationResultsDTO,
} from "@medusajs/framework/types"
import { sendSmtpEmail } from "../dogruadres-access/notifications/smtp/smtp-client"
import { renderVerificationEmail } from "./verification-email"
import { renderCustomerPasswordResetEmail } from "./password-reset-email"
import { renderInvitationEmail } from "./invitation-email"
import { renderStoreApplicationDecisionEmail } from "./store-application-email"
import { renderMfaRecoveryCodesEmail } from "./mfa-recovery-email"
import { renderEmailChangeVerifyEmail, renderEmailChangedNoticeEmail, renderExceptionalRecoveryConsumedEmail } from "./email-change-email"
// Structural source for the runtime SMTP configuration. The concrete
// DogruAdresAccess service is resolved through the container at runtime;
// depending on its class type here would couple this provider module to the
// access module's internals (ADR-0005). Shape mirrors
// ResolvedRuntimeSmtpConfig without importing it.
type SmtpConfigSource = {
  getActiveSmtpConfig: () => Promise<{
    enabled: boolean
    host: string
    port: number
    security: "ssl" | "tls"
    username: string | null
    password: string | null
    from_email: string
    from_name: string | null
  } | null>
}

export class SmtpNotificationProviderService extends AbstractNotificationProviderService {
  static identifier = "notification-smtp"

  constructor(protected readonly container: { dogruadresAccess: SmtpConfigSource }) {
    super()
  }

  async send(
    notification: ProviderSendNotificationDTO
  ): Promise<ProviderSendNotificationResultsDTO> {
    try {
      // Medusa injects a cradle, not an Awilix container. Read on every send;
      // a settings/decryption failure must never fall back to stale env settings.
      // Render/validate inside native dispatch so configuration rejection records
      // Notification failure before settings access or any transport side effect.
      let message: { subject: string; text: string; html?: string }

      switch (notification.template) {
        case "email-verification":
          message = renderVerificationEmail({
            entity_id: notification.to,
            code: notification.data?.code as string,
            expires_at: notification.data?.expires_at as string | undefined,
          })
          break

        case "customer-password-reset":
          message = renderCustomerPasswordResetEmail({ token: notification.data?.token })
          break

        case "email-change-verify":
          message = renderEmailChangeVerifyEmail({ token: notification.data?.token })
          break

        case "email-changed-notice":
          message = renderEmailChangedNoticeEmail()
          break

        case "exceptional-recovery-consumed":
          message = renderExceptionalRecoveryConsumedEmail()
          break

        case "organization-invitation":
          message = renderInvitationEmail({
            inviteUrl: notification.data?.inviteUrl as string,
            recipientEmail: notification.to,
            organizationName: notification.data?.organizationName as string | undefined,
          })
          break

        case "store-application-decision":
          message = renderStoreApplicationDecisionEmail({
            organizationName: notification.data?.organizationName as string,
            recipientEmail: notification.to,
            approved: notification.data?.approved as boolean,
            rejectionReason: notification.data?.rejectionReason as string | undefined,
            storeDashboardUrl: notification.data?.storeDashboardUrl as string | undefined,
          })
          break

        case "mfa-recovery-codes":
          message = renderMfaRecoveryCodesEmail({
            recipientEmail: notification.to,
            recoveryCodes: notification.data?.recoveryCodes as string[],
          })
          break

        default:
          message = {
            subject: (notification.data?.subject as string) || "DogruAdres Bildirimi",
            text: (notification.content?.text as string) || String(notification.data?.text || ""),
            html: (notification.content?.html as string) || (notification.data?.html as string),
          }
      }

      const runtimeConfig = await this.container.dogruadresAccess.getActiveSmtpConfig()

      const result = await sendSmtpEmail(
        {
          to: notification.to,
          ...message,
        },
        runtimeConfig
          ? {
              enabled: runtimeConfig.enabled,
              host: runtimeConfig.host,
              port: runtimeConfig.port,
              security: runtimeConfig.security,
              username: runtimeConfig.username || undefined,
              password: runtimeConfig.password || undefined,
              fromEmail: runtimeConfig.from_email,
              fromName: runtimeConfig.from_name || undefined,
            }
          : undefined
      )

      return { id: result.messageId }
    } catch {
      // Native Notification and event-bus errors may be logged. Never propagate
      // server replies, recipient data, decrypted credentials or message bodies.
      throw new Error("SMTP notification dispatch failed")
    }
  }
}

export default ModuleProvider(Modules.NOTIFICATION, {
  services: [SmtpNotificationProviderService],
})
