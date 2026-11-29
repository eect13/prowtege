import { createRootRoute, Outlet } from "@tanstack/react-router";
import { ContextMenuProvider } from "@/components/context-menu-provider";

export const Route = createRootRoute({
  component: () => (
    <ContextMenuProvider>
      <Outlet />
    </ContextMenuProvider>
  ),
});
