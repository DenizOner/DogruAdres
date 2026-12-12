import { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { AuthWorkflowEvents, Modules } from "@medusajs/framework/utils"
import type { INotificationModuleService } from "@medusajs/framework/types"

export type CustomerPasswordResetPayload = {
  entity_id?: string
  actor_type?: string
  token?: string
}

/**
 * Native Medusa reset tokens are created only by the Auth workflow and
 * bound to their issuing identity. Notify that identity's own address
 * through the installed Notification/SMTP provider for every canonical
 * primary (customer/user/member, KM-11 #780). Never email tokens to any
 * other recipient; the token grants no membership/actor authority.
 */
export default async function customerPasswordResetSubscriber({
  event,
  container,
}: SubscriberArgs<CustomerPasswordResetPayload>) {
  const data = event.data
  if (!data) return
  // KM-11 (#780): canonical Person recovery must work across EVERY native
  // primary binding the Person holds — not only customer. A Person whose
  // primary is user/member previously received NO reset email and NO
  // error (silent drop). The reset token itself is bound by the native
  // Auth workflow to that identity; emailing it to the identity's own
  // address grants no membership/actor authority by itself.
  if (!["customer", "user", "member"].includes(data.actor_type ?? "")) return
  if (typeof data.entity_id !== "string" || !data.entity_id ||
      typeof data.token !== "string" || !data.token) return

  const logger = (container as any).resolve("logger", { allowUnregistered: true }) ?? console
  try {
    const notifications: INotificationModuleService = container.resolve(Modules.NOTIFICATION)
    await notifications.createNotifications({
      to: data.entity_id,
      channel: "email",
      template: "customer-password-reset",
      data: { token: data.token },
    })
    logger?.info?.("[password-reset] Notification accepted by SMTP transport")
  } catch {
    logger?.error?.("[password-reset] Notification dispatch failed")
    throw new Error("Password reset notification dispatch failed")
  }
}

export const config: SubscriberConfig = {
  event: AuthWorkflowEvents.PASSWORD_RESET,
  context: { subscriberId: "customer-password-reset-subscriber" },
}
