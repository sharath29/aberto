// One-off: hand the missions and playbook made before sign-in (user "demo") to a Clerk user.
import { getDb } from "../src/store/db";

const user = process.argv[2];
if (!user) {
  console.error("usage: tsx scripts/assign-owner.ts <clerkUserId>");
  process.exit(1);
}
const db = getDb();
const missions = db.prepare("UPDATE mission SET user_id=? WHERE user_id='demo'").run(user).changes;
const profile = db.prepare("UPDATE seller_profile SET id=? WHERE id='demo'").run(user).changes;
console.log(`${missions} missions and ${profile} profile now belong to ${user}`);
