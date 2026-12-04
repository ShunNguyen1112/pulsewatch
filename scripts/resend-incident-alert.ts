import "../src/lib/load-env";
import { and, desc, eq } from "drizzle-orm";
import { closeDb, getDb } from "@/db";
import { alertChannels, incidents } from "@/db/schema";
import { dispatchAlert } from "@/lib/alerts";

async function main() {
  const incidentId = process.argv[2];
  if (!incidentId) throw new Error("Usage: npm run alert:resend -- <incident-id>");
  const db = getDb();
  const [incident] = await db
    .select()
    .from(incidents)
    .where(eq(incidents.id, incidentId))
    .orderBy(desc(incidents.createdAt))
    .limit(1);
  if (!incident) throw new Error("Incident not found");
  const [channel] = await db
    .select()
    .from(alertChannels)
    .where(and(eq(alertChannels.workspaceId, incident.workspaceId), eq(alertChannels.type, "email"), eq(alertChannels.isActive, true)))
    .limit(1);
  if (!channel) throw new Error("No active email channel");
  const event = incident.status === "resolved" ? "monitor_recovered" : "monitor_down";
  await dispatchAlert({
    incidentId,
    event,
    deliver: true,
    channelId: channel.id,
    deliveryTag: `manual-resend-${Date.now()}`,
  });
  console.log(`✓ Resent ${event} for INC-${incident.number} via ${channel.name}`);
  await closeDb();
}

main().catch(async (error) => {
  console.error("Resend failed:", error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
