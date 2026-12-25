"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Loader2 } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";

function loginError(error: { code?: string; status?: number }) {
  if (error.status === 429) return "登录尝试过于频繁，请稍等一分钟再试。";
  if (error.code === "INVALID_ORIGIN" || error.code === "ORIGIN_NOT_FOUND") {
    return "当前访问地址与工作台的登录配置不一致，请使用初始化时配置的工作台地址。";
  }
  if (error.status && error.status >= 500)
    return "工作台认证服务暂时不可用，请稍后重试。";
  if (["INVALID_EMAIL_OR_PASSWORD", "INVALID_USERNAME_OR_PASSWORD"].includes(error.code || "") || error.status === 401) {
    return "账号或密码不匹配，请使用已创建的工作台账号。";
  }
  return "暂时未能完成登录，请稍后重试或检查工作台配置。";
}

export function LoginForm() {
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();

  return (
    <form
      method="post"
      className="space-y-4"
      aria-busy={pending}
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        setPending(true);
        setError("");
        try {
          const identifier = account.trim();
          const result = identifier.includes("@")
            ? await authClient.signIn.email({ email: identifier, password })
            : await authClient.signIn.username({ username: identifier, password });
          if (result.error) {
            setError(loginError(result.error));
            return;
          }
          router.replace("/feed");
          router.refresh();
        } catch {
          setError("暂时无法连接工作台，请检查网络或确认服务仍在运行。");
        } finally {
          setPending(false);
        }
      }}
    >
      <label className="field" htmlFor="login-account">
        登录账号
        <input
          id="login-account"
          name="username"
          type="text"
          placeholder="用户名或邮箱"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={account}
          onChange={(event) => setAccount(event.target.value)}
          disabled={pending}
          aria-describedby={error ? "login-error" : undefined}
          required
        />
      </label>
      <div className="field">
        <label htmlFor="login-password">密码</label>
        <div className="relative">
          <input
            id="login-password"
            name="password"
            className="pr-12"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={pending}
            aria-describedby={error ? "login-error" : undefined}
            required
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-0.5 top-1/2 size-10 -translate-y-1/2"
            aria-label={showPassword ? "隐藏密码" : "显示密码"}
            aria-pressed={showPassword}
            disabled={pending}
            onClick={() => setShowPassword((value) => !value)}
          >
            {showPassword ? (
              <EyeOff aria-hidden="true" />
            ) : (
              <Eye aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>
      {error && (
        <p
          id="login-error"
          role="alert"
          className="text-sm leading-6 text-destructive"
        >
          {error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="h-11 w-full">
        {pending ? (
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
        ) : (
          <ArrowRight size={16} aria-hidden="true" />
        )}
        {pending ? "正在登录…" : "进入工作台"}
      </Button>
    </form>
  );
}
