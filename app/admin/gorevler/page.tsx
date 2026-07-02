import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { upsertTaskAction, updateTaskStatusAction } from "@/app/actions/priority4-actions";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  EmptyRow,
  Feedback,
  Field,
  FormCard,
  PageHeader,
  ResponsiveTable,
  SearchQuery,
  StatusPill,
  SubmitButton,
  Td,
  Th,
  dateInputValue,
  formatDate,
  queryValue
} from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };
type TaskWithRelations = Prisma.TaskGetPayload<{
  include: {
    assignedUser: true;
    createdBy: true;
    clientCase: true;
    lead: true;
    appointment: true;
  };
}>;

const taskStatuses = [
  ["open", "Açık"],
  ["in_progress", "Devam ediyor"],
  ["done", "Tamamlandı"],
  ["cancelled", "İptal"]
] as const;

export default async function TasksAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageCases(session.role)) redirect("/giris");

  const where =
    session.role === "LAWYER"
      ? {
          OR: [
            { assignedUserId: session.sub },
            { clientCase: { assignedLawyerId: session.sub } },
            { lead: { assignedUserId: session.sub } },
            { appointment: { assignedLawyerId: session.sub } }
          ]
        }
      : {};

  const [tasks, users, cases, leads, appointments] = await Promise.all([
    db.task.findMany({
      where,
      include: { assignedUser: true, createdBy: true, clientCase: true, lead: true, appointment: true },
      orderBy: [{ status: "asc" }, { dueDate: "asc" }, { createdAt: "desc" }],
      take: 150
    }),
    db.user.findMany({ where: { role: { in: ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT"] }, isActive: true }, orderBy: { name: "asc" } }),
    db.clientCase.findMany({ where: session.role === "LAWYER" ? { assignedLawyerId: session.sub } : {}, orderBy: { createdAt: "desc" }, take: 200 }),
    db.lead.findMany({ where: session.role === "LAWYER" ? { assignedUserId: session.sub } : {}, orderBy: { createdAt: "desc" }, take: 200 }),
    db.appointment.findMany({ where: session.role === "LAWYER" ? { assignedLawyerId: session.sub } : {}, orderBy: { preferredDate: "desc" }, take: 200 })
  ]);

  const editId = queryValue(query, "edit");
  const editing = tasks.find((task) => task.id === editId);

  return (
    <div className="space-y-6">
      <PageHeader title="Görevler" description="Dosya, lead ve randevu bazlı görevleri takip edin." />
      <Feedback query={query} />
      <FormCard title={editing ? "Görevi düzenle" : "Yeni görev"} description="Görevler isteğe bağlı olarak dosya, lead veya randevu ile ilişkilendirilebilir.">
        <TaskForm item={editing} users={users} cases={cases} leads={leads} appointments={appointments} />
      </FormCard>
      <FormCard title="Görev listesi" description={`${tasks.length} görev listeleniyor.`}>
        <ResponsiveTable>
          <thead>
            <tr>
              <Th>Görev</Th>
              <Th>İlişki</Th>
              <Th>Atanan</Th>
              <Th>Öncelik</Th>
              <Th>Termin</Th>
              <Th>Durum</Th>
              <Th>İşlem</Th>
            </tr>
          </thead>
          <tbody>
            {tasks.length ? (
              tasks.map((task) => (
                <tr key={task.id}>
                  <Td>
                    <div className="font-medium">{task.title}</div>
                    <div className="text-xs text-muted-foreground">{task.description ?? "Açıklama yok"}</div>
                  </Td>
                  <Td>{relationLabel(task)}</Td>
                  <Td>{task.assignedUser?.name ?? task.assignedUser?.email ?? "-"}</Td>
                  <Td><StatusPill tone={task.priority === "critical" || task.priority === "high" ? "warning" : "muted"}>{priorityLabel(task.priority)}</StatusPill></Td>
                  <Td>{formatDate(task.dueDate)}</Td>
                  <Td><StatusPill tone={task.status === "open" ? "warning" : task.status === "cancelled" ? "danger" : "default"}>{taskStatusLabel(task.status)}</StatusPill></Td>
                  <Td>
                    <div className="grid gap-2">
                      <Link href={`/admin/gorevler?edit=${task.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link>
                      <div className="flex flex-wrap gap-2">
                        <TaskStatusForm id={task.id} status="in_progress" label="Başlat" />
                        <TaskStatusForm id={task.id} status="done" label="Tamamla" />
                        <TaskStatusForm id={task.id} status="cancelled" label="İptal" />
                      </div>
                    </div>
                  </Td>
                </tr>
              ))
            ) : (
              <EmptyRow colSpan={7} />
            )}
          </tbody>
        </ResponsiveTable>
      </FormCard>
    </div>
  );
}

function TaskForm({
  item,
  users,
  cases,
  leads,
  appointments
}: {
  item?: TaskWithRelations;
  users: Array<{ id: string; name: string | null; email: string }>;
  cases: Array<{ id: string; title: string }>;
  leads: Array<{ id: string; fullName: string; category: string }>;
  appointments: Array<{ id: string; fullName: string; preferredDate: Date }>;
}) {
  return (
    <form action={upsertTaskAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <input type="hidden" name="returnPath" value={item ? `/admin/gorevler?edit=${item.id}` : "/admin/gorevler"} />
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Başlık">
          <Input name="title" defaultValue={item?.title ?? ""} required />
        </Field>
        <Field label="Durum">
          <Select name="status" defaultValue={item?.status ?? "open"}>
            {taskStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
        <Field label="Öncelik">
          <Select name="priority" defaultValue={item?.priority ?? "normal"}>
            <option value="low">Düşük</option>
            <option value="normal">Normal</option>
            <option value="high">Yüksek</option>
            <option value="critical">Kritik</option>
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        <Field label="Termin">
          <Input name="dueDate" type="date" defaultValue={dateInputValue(item?.dueDate)} />
        </Field>
        <Field label="Atanan">
          <Select name="assignedUserId" defaultValue={item?.assignedUserId ?? ""}>
            <option value="">Atanmadı</option>
            {users.map((user) => <option key={user.id} value={user.id}>{user.name ?? user.email}</option>)}
          </Select>
        </Field>
        <Field label="Varlık türü">
          <Input name="entityType" defaultValue={item?.entityType ?? ""} placeholder="case, lead, appointment" />
        </Field>
        <Field label="Varlık ID">
          <Input name="entityId" defaultValue={item?.entityId ?? ""} />
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Dosya">
          <Select name="caseId" defaultValue={item?.caseId ?? ""}>
            <option value="">Bağlı değil</option>
            {cases.map((clientCase) => <option key={clientCase.id} value={clientCase.id}>{clientCase.title}</option>)}
          </Select>
        </Field>
        <Field label="Lead">
          <Select name="leadId" defaultValue={item?.leadId ?? ""}>
            <option value="">Bağlı değil</option>
            {leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.fullName} · {lead.category}</option>)}
          </Select>
        </Field>
        <Field label="Randevu">
          <Select name="appointmentId" defaultValue={item?.appointmentId ?? ""}>
            <option value="">Bağlı değil</option>
            {appointments.map((appointment) => <option key={appointment.id} value={appointment.id}>{appointment.fullName} · {formatDate(appointment.preferredDate)}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Açıklama">
        <Textarea name="description" defaultValue={item?.description ?? ""} />
      </Field>
      <SubmitButton>{item ? "Görevi güncelle" : "Görev oluştur"}</SubmitButton>
    </form>
  );
}

function TaskStatusForm({ id, status, label }: { id: string; status: string; label: string }) {
  return (
    <form action={updateTaskStatusAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <input type="hidden" name="returnPath" value="/admin/gorevler" />
      <Button type="submit" size="sm" variant="outline">{label}</Button>
    </form>
  );
}

function relationLabel(task: TaskWithRelations) {
  if (task.clientCase) return `Dosya: ${task.clientCase.title}`;
  if (task.lead) return `Lead: ${task.lead.fullName}`;
  if (task.appointment) return `Randevu: ${task.appointment.fullName}`;
  return task.entityType && task.entityId ? `${task.entityType}: ${task.entityId}` : "-";
}

function taskStatusLabel(value: string) {
  return taskStatuses.find(([status]) => status === value)?.[1] ?? value;
}

function priorityLabel(value: string) {
  const labels: Record<string, string> = {
    low: "Düşük",
    normal: "Normal",
    high: "Yüksek",
    critical: "Kritik"
  };
  return labels[value] ?? value;
}
