import { useMemo, useState } from "react";
import { FolderTreeIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createOrgDepartment,
  deleteOrgDepartment,
  updateOrgDepartment,
  type OrgChannel,
  type OrgDepartment,
  type OrgMember,
} from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
import { selectClass } from "./member-controls";
import type { OrgAction } from "./use-org-action";

// Iterative ancestry prevents a malformed/cyclic response from hanging rendering.
export function departmentPath(
  department: OrgDepartment,
  entries: OrgDepartment[],
): string {
  const names = [department.name];
  const visited = new Set([department.id]);
  let parent = entries.find((entry) => entry.id === department.parent_id);
  while (parent && !visited.has(parent.id)) {
    names.unshift(parent.name);
    visited.add(parent.id);
    const id = parent.parent_id;
    parent = entries.find((entry) => entry.id === id);
  }
  return names.join(" / ");
}

export interface DepartmentTreeNode {
  department: OrgDepartment;
  path: string;
  depth: number;
}

/** Order departments depth-first as a cycle-safe DingTalk hierarchy list. */
export function buildDepartmentTree(
  departments: OrgDepartment[],
): DepartmentTreeNode[] {
  const byId = new Map(departments.map((dept) => [dept.id, dept]));
  const childrenMap = new Map<string, OrgDepartment[]>();
  const roots: OrgDepartment[] = [];

  for (const dept of departments) {
    if (dept.parent_id && dept.parent_id !== dept.id && byId.has(dept.parent_id)) {
      const siblings = childrenMap.get(dept.parent_id) ?? [];
      siblings.push(dept);
      childrenMap.set(dept.parent_id, siblings);
    } else {
      roots.push(dept);
    }
  }

  const ordered: DepartmentTreeNode[] = [];
  const visited = new Set<string>();

  const walk = (dept: OrgDepartment, depth: number) => {
    if (visited.has(dept.id)) return;
    visited.add(dept.id);
    ordered.push({
      department: dept,
      path: departmentPath(dept, departments),
      depth,
    });
    for (const child of childrenMap.get(dept.id) ?? []) {
      walk(child, depth + 1);
    }
  };

  for (const root of roots) {
    walk(root, 0);
  }
  // Recover disconnected cyclic components deterministically.
  for (const dept of departments) {
    if (!visited.has(dept.id)) {
      walk(dept, 0);
    }
  }

  return ordered;
}

export function DepartmentOptions({
  departments,
  copy,
}: {
  departments: OrgDepartment[];
  copy: OrgCopy;
}) {
  return (
    <>
      <option value="">{copy.root}</option>
      {departments.map((department) => (
        <option key={department.id} value={department.id}>
          {departmentPath(department, departments)}
        </option>
      ))}
    </>
  );
}

export function DepartmentPanel({
  orgId,
  departments,
  channels = [],
  members = [],
  manage,
  copy,
  action,
  onFilterByDepartment,
}: {
  orgId: string;
  departments: OrgDepartment[];
  channels?: OrgChannel[];
  members?: OrgMember[];
  manage: boolean;
  copy: OrgCopy;
  action: OrgAction;
  onFilterByDepartment?: (deptId: string) => void;
}) {
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editParent, setEditParent] = useState("");
  const parentId = departments.some((entry) => entry.id === parent)
    ? parent
    : "";

  const tree = useMemo(() => buildDepartmentTree(departments), [departments]);
  const channelCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const channel of channels) {
      if (!channel.department_id) continue;
      counts.set(
        channel.department_id,
        (counts.get(channel.department_id) ?? 0) + 1,
      );
    }
    return counts;
  }, [channels]);
  const memberStats = useMemo(() => {
    const stats = new Map<string, { human: number; agent: number }>();
    for (const m of members) {
      if (!m.department_id) continue;
      const cur = stats.get(m.department_id) ?? { human: 0, agent: 0 };
      if (m.kind === "human") cur.human += 1;
      else cur.agent += 1;
      stats.set(m.department_id, cur);
    }
    return stats;
  }, [members]);

  return (
    <section className="space-y-3" aria-label={copy.departments}>
      <h2 className="text-lg font-semibold">{copy.departments}</h2>
      {!departments.length && (
        <p className="text-sm text-muted-foreground">{copy.none}</p>
      )}
      {tree.length > 0 && (
        <ul className="space-y-2">
          {tree.map(({ department, path, depth }) => {
            const deptChannels = channelCounts.get(department.id) ?? 0;
            const deptMembers = memberStats.get(department.id);
            const isEditing = editingId === department.id;
            return (
              <li
                key={department.id}
                style={{ marginLeft: `${Math.min(depth, 5) * 18}px` }}
                className="space-y-2 rounded-xl border border-border bg-card p-3"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <FolderTreeIcon className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1 basis-40">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 break-words text-sm font-medium">
                        {path}
                      </span>
                      {deptChannels > 0 && (
                        <Badge variant="secondary" className="text-xs">
                          #{deptChannels}
                        </Badge>
                      )}
                      {deptMembers && (
                        <Badge variant="outline" className="text-xs">
                          {copy.human} {deptMembers.human} · {copy.agent} {deptMembers.agent}
                        </Badge>
                      )}
                    </div>
                  </div>
                  {onFilterByDepartment && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onFilterByDepartment(department.id)}
                    >
                      {copy.filterByDept}
                    </Button>
                  )}
                  {manage && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`${copy.edit}: ${department.name}`}
                        onClick={() => {
                          if (isEditing) {
                            setEditingId(null);
                          } else {
                            setEditingId(department.id);
                            setEditName(department.name);
                            setEditParent(department.parent_id ?? "");
                          }
                        }}
                      >
                        {copy.edit}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={action.busy}
                        aria-label={`${copy.delete}: ${department.name}`}
                        onClick={() =>
                          action.request({
                            title: copy.confirmDept,
                            description: `${department.name}. ${copy.deptCascade}`,
                            run: () => deleteOrgDepartment(orgId, department.id),
                          })
                        }
                      >
                        {copy.delete}
                      </Button>
                    </>
                  )}
                </div>
                {manage && isEditing && (
                  <form
                    className="flex flex-wrap items-end gap-2 border-t border-border pt-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!editName.trim() || action.busy) return;
                      void action.run(async () => {
                        await updateOrgDepartment(orgId, department.id, {
                          name: editName.trim(),
                          parent_id: editParent || null,
                        });
                        setEditingId(null);
                      });
                    }}
                  >
                    <Input
                      required
                      aria-label={`${copy.name}: ${department.name}`}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="h-8 min-w-0 flex-1 basis-40 text-xs"
                    />
                    <select
                      aria-label={`${copy.parent}: ${department.name}`}
                      className={selectClass}
                      value={editParent}
                      onChange={(e) => setEditParent(e.target.value)}
                    >
                      <option value="">{copy.root}</option>
                      {departments
                        .filter((d) => d.id !== department.id)
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {departmentPath(d, departments)}
                          </option>
                        ))}
                    </select>
                    <Button size="sm" disabled={action.busy || !editName.trim()}>
                      {copy.save}
                    </Button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {manage && (
        <form
          className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-muted/20 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim() || action.busy) return;
            void action.run(async () => {
              await createOrgDepartment(orgId, name.trim(), parentId || null);
              setName("");
            });
          }}
        >
          <label className="min-w-0 flex-1 basis-48 space-y-1 text-sm">
            <span className="block font-medium">{copy.name}</span>
            <Input
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="grid min-w-0 gap-1 text-sm">
            <span className="font-medium">{copy.parent}</span>
            <select
              className={selectClass}
              value={parentId}
              onChange={(event) => setParent(event.target.value)}
            >
              <DepartmentOptions departments={departments} copy={copy} />
            </select>
          </label>
          <Button disabled={action.busy || !name.trim()}>{copy.addDept}</Button>
        </form>
      )}
    </section>
  );
}
