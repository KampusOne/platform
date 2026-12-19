import { useAuth } from "@/src/auth/auth-context";
import { Thread } from "./group-thread";

/** Retain legacy links, memberships, approvals and study history in the shared conversation. */
export function StudentGroup({ id }: { id: string }) {
  const { user } = useAuth();
  return <Thread key={[id, user?.id, user?.universityId].join(":")} target={id} byInvite={false} legacy />;
}
