import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { CashCalendar } from "@/components/register-calendar";

export const Route = createFileRoute("/calendar")({ component: CalendarPage });

function CalendarPage() {
  return (
    <AppShell
      title="Calendar"
      description="Configurable Month, Week, and Agenda cash board. Click a card to edit, or use ⋯ / right-click → Move to date."
      wide
    >
      <CashCalendar />
    </AppShell>
  );
}
