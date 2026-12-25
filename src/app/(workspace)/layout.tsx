import { requireUser } from "@/server/session";
import { Shell } from "@/components/shell/shell";
import { cookies } from "next/headers";
export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) { const user = await requireUser(); const store = await cookies(); return <Shell name={user.name} defaultOpen={store.get("sidebar_state")?.value !== "false"}>{children}</Shell>; }

