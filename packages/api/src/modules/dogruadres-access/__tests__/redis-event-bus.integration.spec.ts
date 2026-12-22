import { Modules } from "@medusajs/framework/utils"
import { moduleIntegrationTestRunner } from "@medusajs/test-utils"

type PublishedEvent = {
  name: string
  data: Record<string, unknown>
  metadata?: Record<string, unknown>
}

type EventBusService = {
  subscribe: (
    eventName: string,
    subscriber: (event: PublishedEvent) => Promise<void> | void,
    options?: { subscriberId?: string }
  ) => void
  emit: (event: PublishedEvent) => Promise<void>
}

let activeMedusaApp: {
  onApplicationPrepareShutdown: () => Promise<void>
  onApplicationShutdown: () => Promise<void>
} | undefined

const redisUrl = process.env.EVENTS_REDIS_URL
if (!redisUrl) {
  throw new Error("EVENTS_REDIS_URL is required by the isolated Redis Event Bus integration test.")
}

moduleIntegrationTestRunner<EventBusService>({
  moduleName: Modules.EVENT_BUS,
  resolve: "@medusajs/medusa/event-bus-redis",
  moduleOptions: {
    redisUrl,
    queueName: `dogruadres-event-bus-integration-${process.pid}`,
    jobOptions: {
      attempts: 1,
      removeOnComplete: { age: 300, count: 100 },
      removeOnFail: { age: 600, count: 100 },
    },
  },
  hooks: {
    afterModuleInit: async (medusaApp) => {
      activeMedusaApp = medusaApp
    },
  },
  testSuite: ({ service }) => {
    afterEach(async () => {
      // ModuleTestRunner keeps its injected PostgreSQL connection alive and
      // therefore does not run module lifecycle shutdown automatically.
      // Explicitly stop the actual Redis worker, queue, and connection.
      if (activeMedusaApp) {
        await activeMedusaApp.onApplicationPrepareShutdown()
        await activeMedusaApp.onApplicationShutdown()
        activeMedusaApp = undefined
      }
    })

    it(
      "publishes through the real Medusa 2.22.3 Redis Event Bus and executes its subscriber",
      async () => {
        const eventBus = service
        const eventName = `dogruadres.integration.${Date.now()}.${Math.random().toString(16).slice(2)}`
        const payload = {
          source: "isolated-ci",
          eventId: `evt-${Date.now()}`,
          value: "redis-event-bus-roundtrip",
        }

        let resolveReceived!: (event: PublishedEvent) => void
        let rejectTimeout!: (error: Error) => void
        const received = new Promise<PublishedEvent>((resolve, reject) => {
          resolveReceived = resolve
          rejectTimeout = reject
        })
        const timeout = setTimeout(
          () => rejectTimeout(new Error("Redis Event Bus subscriber did not receive the published event within 15 seconds.")),
          15_000
        )

        eventBus.subscribe(
          eventName,
          async (event) => {
            clearTimeout(timeout)
            resolveReceived(event)
          },
          { subscriberId: `subscriber-${eventName}` }
        )

        try {
          await eventBus.emit({
            name: eventName,
            data: payload,
            metadata: { source: "dogruadres-redis-integration" },
          })

          const event = await received
          expect(event.name).toBe(eventName)
          expect(event.data).toEqual(payload)
          expect(event.metadata).toEqual(
            expect.objectContaining({
              source: "dogruadres-redis-integration",
              created_at: expect.any(Date),
              published_at: expect.any(Date),
            })
          )
        } finally {
          clearTimeout(timeout)
        }
      },
      20_000
    )

    it(
      "retains a final-attempt subscriber error as a completed job, not a BullMQ failed job",
      async () => {
        const eventBus = service
        const eventName = `dogruadres.failure.${Date.now()}.${Math.random().toString(16).slice(2)}`
        const queue = (service as any).queue_

        eventBus.subscribe(
          eventName,
          async () => {
            throw new Error("synthetic-subscriber-failure")
          },
          { subscriberId: `subscriber-${eventName}` }
        )

        await eventBus.emit({
          name: eventName,
          data: { eventId: `failure-${Date.now()}` },
        })

        const deadline = Date.now() + 10_000
        let completedJob: any
        while (Date.now() < deadline) {
          const jobs = await queue.getJobs(["completed"], 0, 100)
          completedJob = jobs.find((job: any) => job.name === eventName)
          if (completedJob) break
          await new Promise((resolve) => setTimeout(resolve, 50))
        }

        expect(completedJob).toBeDefined()
        expect(await completedJob.getState()).toBe("completed")
        expect(Array.isArray(completedJob.returnvalue)).toBe(true)

        const failedJobs = await queue.getJobs(["failed"], 0, 100)
        expect(failedJobs.some((job: any) => job.name === eventName)).toBe(false)
      },
      20_000
    )
  },
})
