import dogruadresHrDocumentExpiryJob from "../dogruadres-hr-document-expiry"
import { DOGRUADRES_HR_MODULE } from "../../modules/dogruadres-hr/constants"

describe("dogruadres HR document expiry scheduled job", () => {
  it("delegates once to the HR module and returns the queued count unchanged", async () => {
    const queueDocumentExpiryNotifications = jest.fn().mockResolvedValue({ queued: 3 })
    const container = { resolve: jest.fn().mockReturnValue({ queueDocumentExpiryNotifications }) } as any
    await expect(dogruadresHrDocumentExpiryJob(container)).resolves.toEqual({ queued: 3 })
    expect(container.resolve).toHaveBeenCalledWith(DOGRUADRES_HR_MODULE)
    expect(queueDocumentExpiryNotifications).toHaveBeenCalledTimes(1)
  })

  it("does not swallow an HR module failure", async () => {
    const error = new Error("synthetic HR queue failure")
    const container = { resolve: jest.fn().mockReturnValue({ queueDocumentExpiryNotifications: jest.fn().mockRejectedValue(error) }) } as any
    await expect(dogruadresHrDocumentExpiryJob(container)).rejects.toBe(error)
  })
})
