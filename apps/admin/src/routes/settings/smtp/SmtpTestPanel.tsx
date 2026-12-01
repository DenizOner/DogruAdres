import React from "react"
import { Container, Heading, Text, Input, Button, Alert, Label } from "@medusajs/ui"
import { useTranslation } from "react-i18next"

interface SmtpTestPanelProps {
  testResult: { ok: boolean; message: string } | null
  testRecipient: string
  setTestRecipient: (val: string) => void
  testRecipientRef: React.RefObject<HTMLInputElement>
  testing: boolean
  onTest: () => void
}

export function SmtpTestPanel({
  testResult,
  testRecipient,
  setTestRecipient,
  testRecipientRef,
  testing,
  onTest,
}: SmtpTestPanelProps) {
  const { t } = useTranslation()

  return (
    <Container className="p-6 space-y-4 rounded-xl border border-ui-border-base bg-ui-bg-base">
      <div>
        <Heading level="h2" className="text-lg font-bold text-ui-fg-base">
          {t("smtp.testTitle")}
        </Heading>
        <Text className="text-xs text-ui-fg-subtle">
          {t("smtp.testDesc")}
        </Text>
      </div>

      {testResult && (
        <Alert
          variant={testResult.ok ? "success" : "error"}
          role={testResult.ok ? "status" : "alert"}
          aria-live={testResult.ok ? "polite" : "assertive"}
          className="my-2"
        >
          {testResult.message}
        </Alert>
      )}

      <div className="flex flex-col sm:flex-row gap-3 items-end">
        <div className="flex-1 space-y-1.5 w-full">
          <Label htmlFor="test-recipient" className="text-xs font-semibold text-ui-fg-base">
            {t("smtp.testRecipientLabel")}
          </Label>
          <Input
            id="test-recipient"
            ref={testRecipientRef}
            type="email"
            value={testRecipient}
            onChange={(e) => setTestRecipient(e.target.value)}
            placeholder={t("smtp.testRecipientPlaceholder")}
            className="min-h-[48px]"
          />
        </div>
        <Button
          type="button"
          onClick={onTest}
          disabled={testing}
          variant="secondary"
          className="min-h-[48px] px-5 font-semibold text-ui-fg-base"
        >
          {testing ? t("smtp.testingBtn") : t("smtp.testBtn")}
        </Button>
      </div>
    </Container>
  )
}
