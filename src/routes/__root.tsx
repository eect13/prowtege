import { createRootRoute, Outlet } from "@tanstack/react-router";
import { AppLockGate } from "@/components/app-lock-gate";
import { ContextMenuProvider } from "@/components/context-menu-provider";

export const Route = createRootRoute({
  component: () => (
    <AppLockGate>
      <ContextMenuProvider>
        <Outlet />
      </ContextMenuProvider>
    </AppLockGate>
  ),
});
