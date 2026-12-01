import { useCallback, useEffect, useState } from "react"

export interface VendorOrgInfo {
  id: string
  name: string
  role: string
  status?: string
}

interface UseVendorOrgContextOptions {
  onError?: (msg: string) => void
  onUnauthorized?: () => void
  errorFetchOrgsMessage?: string
  errorNoOrgsMessage?: string
}

export function useVendorOrgContext(options: UseVendorOrgContextOptions = {}) {
  const [csrfToken, setCsrfToken] = useState<string>("")
  const [organizations, setOrganizations] = useState<VendorOrgInfo[]>([])
  const [loadingOrgs, setLoadingOrgs] = useState<boolean>(true)
  const [unauthorized, setUnauthorized] = useState<boolean>(false)

  const refreshContext = useCallback(async () => {
    setLoadingOrgs(true)
    setUnauthorized(false)
    try {
      const sessionRes = await fetch("/personal/session", {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      })
      if (!sessionRes.ok) {
        setUnauthorized(true)
        options.onUnauthorized?.()
        return null
      }
      const sessionData = await sessionRes.json()
      if (typeof sessionData?.csrf_token === "string") {
        setCsrfToken(sessionData.csrf_token)
      }

      const orgRes = await fetch("/personal/organizations", {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      }).catch(() => null)

      if (!orgRes || !orgRes.ok) {
        if (options.errorFetchOrgsMessage) options.onError?.(options.errorFetchOrgsMessage)
        return null
      }

      const orgData = await orgRes.json()
      const orgList: VendorOrgInfo[] = Array.isArray(orgData?.organizations)
        ? orgData.organizations
        : orgData?.id
        ? [{ id: orgData.id, name: orgData.name || orgData.id, role: orgData.role, status: orgData.status }]
        : []

      setOrganizations(orgList)
      if (orgList.length === 0 && options.errorNoOrgsMessage) {
        options.onError?.(options.errorNoOrgsMessage)
      }
      return orgList
    } finally {
      setLoadingOrgs(false)
    }
  }, [options.errorFetchOrgsMessage, options.errorNoOrgsMessage])

  useEffect(() => {
    void refreshContext()
  }, [refreshContext])

  return {
    csrfToken,
    organizations,
    loadingOrgs,
    unauthorized,
    refreshContext,
  }
}
