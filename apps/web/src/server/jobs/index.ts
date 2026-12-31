/**
 * Scheduled work, run inside the custom server. Times are India's, whatever the machine is set to. The server runs
 * as ONE instance (ecosystem.config.cjs), so every job runs once. To add a job: one line in JOBS.
 */
import { TIME_ZONE } from "@hetal/core";
import cron from "node-cron";
import { bookRepeats } from "../services/accountsEntries";
import { housekeeping } from "./housekeeping";
import { approvalReminder, eveningCheck, morningBriefing, paymentReminder } from "./reminders";

export const JOBS: { name: string; schedule: string; run: () => Promise<void> }[] = [
  { name: "morning-briefing", schedule: "0 9 * * *", run: morningBriefing },
  { name: "approval-reminder", schedule: "*/30 9-20 * * *", run: approvalReminder },
  { name: "evening-check", schedule: "0 17 * * *", run: eveningCheck },
  { name: "payment-reminder", schedule: "*/15 9-20 * * *", run: () => paymentReminder() },
  // Every hour, so one missed while the server was down is booked soon after it is back.
  { name: "repeating-expenses", schedule: "5 * * * *", run: async () => void (await bookRepeats()) },
  { name: "housekeeping", schedule: "15 3 * * *", run: () => housekeeping() },
];

export function startJobs(): { stop(): void } {
  const tasks = JOBS.map((job) =>
    cron.schedule(
      job.schedule,
      async () => {
        const started = Date.now();
        try {
          await job.run();
          console.log(`[job] ${job.name} done in ${Date.now() - started} ms`);
        } catch (err) {
          console.error(`[job] ${job.name} failed`, err);
        }
      },
      { name: job.name, timezone: TIME_ZONE, noOverlap: true },
    ),
  );
  console.log(`> ${tasks.length} scheduled jobs (${TIME_ZONE})`);
  return { stop: () => tasks.forEach((task) => void task.stop()) };
}
