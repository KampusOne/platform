import { useLocalSearchParams } from "expo-router";
import { useAuth } from "@/src/auth/auth-context";
import { Thread } from "@/src/components/group-thread";
export default function Circle() {
  const { user } = useAuth(),
    { invite, id } = useLocalSearchParams<{ id?: string; invite?: string }>();
  return (
    <Thread
      key={user?.id + "." + user?.universityId + "." + (invite || id)}
      target={invite || id || ""}
      byInvite={!!invite}
    />
  );
}
