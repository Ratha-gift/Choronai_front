"use client";
import { useCollection } from "@/data/collections";
import type { Row } from "@/data/types";
import type { Label } from "@/i18n";
import { resources } from "@/features/resources";
import { ResourcePage } from "@/features/resources/resource-page";
import { useMayManageGroup } from "@/features/settings/permissions";
import { useSession } from "@/lib/auth";

/** User management. Open shifts are shown on the Registers page. */
export function UsersPage() {
  const base = resources["people/users"];
  // Nobody may give more rights than they have (the server checks it too).
  const groups = useCollection("userGroups").rows;
  const mayManageGroup = useMayManageGroup();
  const me = useSession()?.username;
  const groupOf = (row: Row) =>
    groups.find(
      (group) =>
        group.id === row.groupId ||
        String(group.description) === String(row.group) ||
        String(group.name) === String(row.group),
    );
  const assignable = groups.filter((group) => mayManageGroup(group));
  return (
    <ResourcePage
      def={{
        ...base,
        canManageRow: (row) =>
          row.username === me || mayManageGroup(groupOf(row)),
        fields: (base.fields ?? []).map((field) =>
          field.key === "group"
            ? {
                ...field,
                collection: undefined,
                options: assignable.map((group): [string, Label] => {
                  const name = String(group.description || group.name);
                  return [name, [name, name]];
                }),
              }
            : field,
        ),
      }}
    />
  );
}
