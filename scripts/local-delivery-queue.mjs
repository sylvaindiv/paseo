import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const sha = /^[a-f0-9]{40}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function openDeliveryQueue(state) {
  const file = join(state, "approved-deliveries.json");
  const entries = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  if (
    !entries ||
    typeof entries !== "object" ||
    Array.isArray(entries) ||
    Object.entries(entries).some(
      ([id, entry]) =>
        !uuid.test(id) ||
        !entry ||
        !["En cours", "À tester", "Validé", "En attente", "En livraison", "Livré"].includes(
          entry.status,
        ) ||
        !Array.isArray(entry.commits) ||
        entry.commits.some((commit) => !sha.test(commit)),
    )
  )
    throw new Error("Invalid delivery queue");
  return {
    entries,
    save() {
      const temporary = `${file}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify(entries, null, 2) + "\n", { mode: 0o600 });
      renameSync(temporary, file);
    },
  };
}

export function updateDelivery(queue, [task, action, ...commits]) {
  if (!uuid.test(task ?? "")) throw new Error("Use the shared project task ID");
  const previous = queue.entries[task];
  if (action === "work") commits = [];
  if (!["work", "test", "approve"].includes(action))
    throw new Error("Expected work, test, or approve");
  if (action === "approve") {
    if (!previous || previous.commits.join() !== commits.join()) {
      throw new Error("Approval must refer to the exact Git commits tested in Dev");
    }
    if (previous.status === "En cours") throw new Error("Test the changes in Dev before approval");
    if (previous.status !== "À tester") return;
    previous.status = "Validé";
  } else {
    if (action === "test" && (!commits.length || commits.some((commit) => !sha.test(commit)))) {
      throw new Error("Record the exact Git commits tested in Dev");
    }
    if (previous?.status === "En livraison") throw new Error("Delivery is already in progress");
    if (action === "test" && previous?.commits.join() === commits.join()) return;
    queue.entries[task] = { status: action === "work" ? "En cours" : "À tester", commits };
  }
  queue.save();
}

export function pendingDeliveries(queue) {
  return Object.values(queue.entries).filter(({ status }) =>
    ["Validé", "En attente", "En livraison"].includes(status),
  );
}
