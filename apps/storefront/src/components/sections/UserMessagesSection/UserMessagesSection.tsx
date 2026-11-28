"use client"

/** External TalkJS inbox removed by Product Owner decision (#161, #211). */
export const UserMessagesSection = () => {
  return (
    <section
      className="border rounded-sm p-6 bg-component-secondary"
      data-testid="user-messages-disabled"
    >
      <h1 className="heading-md text-primary mb-2">Mesajlar</h1>
      <p className="label-md text-secondary">
        Harici mesajlaşma servisi DoğruAdres platformunda devre dışıdır.
      </p>
    </section>
  )
}
