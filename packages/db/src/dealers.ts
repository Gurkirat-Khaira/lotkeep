// Dealer listing outside a dealer context (Plan 1 Task 7). Forced RLS hides every row until a dealer
// is chosen, so these go through vetted SECURITY DEFINER functions owned by dms_lister.
import { invalid, isUuid } from "@dms/core";
import { sql } from "drizzle-orm";
import { toDbError } from "./errors";
import type { Role } from "./schema";
import { getAppDb } from "./tenant";

export type UserDealer = { dealerId: string; membershipId: string; role: Role };

/**
 * The dealers a user belongs to (active memberships only), for the login and dealer-switcher
 * flows. Only call it with the user id of a verified session; it returns ids and roles only.
 */
export async function dealersForUser(userId: string): Promise<UserDealer[]> {
  if (!isUuid(userId)) throw invalid({ userId: "must be a uuid" });
  try {
    const r = await getAppDb().execute(
      sql`select dealer_id, membership_id, role from app.dealers_for_user(${userId}::uuid)`,
    );
    return (r.rows as { dealer_id: string; membership_id: string; role: Role }[]).map((row) => ({
      dealerId: row.dealer_id,
      membershipId: row.membership_id,
      role: row.role,
    }));
  } catch (e) {
    throw toDbError(e);
  }
}
