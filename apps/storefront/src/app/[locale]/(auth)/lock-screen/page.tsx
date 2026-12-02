import type { Metadata } from "next"
import { LockScreenClient } from "./LockScreenClient"

export const metadata: Metadata = {
  title: "Oturum Kilitli | DoğruAdres",
  robots: { index: false, follow: false },
}

export default function LockScreenPage() {
  return <LockScreenClient />
}
