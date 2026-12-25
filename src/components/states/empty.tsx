import { Inbox } from "lucide-react";
export function Empty({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) { return <div className="flex min-h-56 flex-col items-center justify-center gap-3 px-6 py-10 text-center"><div className="icon-box text-muted-foreground"><Inbox size={22} /></div><h3 className="font-medium">{title}</h3><p className="max-w-md text-sm text-muted-foreground">{description}</p>{action && <div className="mt-2">{action}</div>}</div>; }

