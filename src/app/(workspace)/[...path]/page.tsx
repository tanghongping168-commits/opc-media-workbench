import { notFound, redirect } from "next/navigation";
import { FeedPage, SettingsPage } from "@/components/features/workspace";
import { Reader } from "@/components/features/reader";
import { XDynamicsPreview } from "@/components/features/x-dynamics-preview";
import { InboxPage } from "@/components/features/inbox";
import { LibraryPage } from "@/components/features/library";
const pages: Record<string, React.ComponentType> = {
  feed: FeedPage,
  inbox: InboxPage,
  library: LibraryPage,
  settings: SettingsPage,
  "x-preview": () => <XDynamicsPreview standalone />,
};
export default async function FeaturePage({
  params,
}: {
  params: Promise<{ path: string[] }>;
}) {
  const { path } = await params;
  if (path.length === 1 && ["dashboard", "sources"].includes(path[0]))
    redirect("/feed");
  if (path.length === 2 && path[0] === "items") return <Reader id={path[1]} />;
  if (path.length === 1 && pages[path[0]]) {
    const Page = pages[path[0]];
    return <Page />;
  }
  notFound();
}
