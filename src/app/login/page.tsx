import { getSession } from "@/server/session";
import { redirect } from "next/navigation";
import { LoginForm } from "./form";
export default async function LoginPage() {
  if (await getSession()) redirect("/feed");
  return (
    <main className="workspace-main grid min-h-svh place-items-center overflow-hidden px-5 py-12">
      <div className="w-full max-w-[440px]">
        <div className="mb-8 text-center">
          <p className="mb-5 text-4xl font-semibold tracking-[-.06em]">
            OPC<span className="text-primary">.</span>
          </p>
          <h1 className="page-heading">回到你的阅读空间</h1>
          <p className="mt-3 text-sm leading-7 text-muted-foreground">
            关注博主，集中阅读文章和视频。
          </p>
        </div>
        <div className="panel p-6 sm:p-8">
          <LoginForm />
        </div>
        <p className="mt-6 text-center text-xs leading-6 text-muted-foreground">
          私人工作台，仅限已创建的所有者登录。
          <br />
          支持用户名或邮箱登录。本机账号信息见初始化生成的账号文件。
        </p>
      </div>
    </main>
  );
}

