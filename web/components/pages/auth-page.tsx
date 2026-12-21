"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { LoginBrandPanel } from "@/components/booking/login-brand-panel";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { TextField } from "@/components/ui/text-field";
import { ApiError, api } from "@/lib/api";
import { useAppVersion } from "@/lib/app-version";
import { setSession } from "@/lib/auth";
import { toast } from "@/lib/toast";
import type { User } from "@/lib/types";

type Fields = Partial<Record<"name" | "email" | "password" | "passwordConfirm", string>>;

// 다른 사이트로 보내지 않게 같은 origin 경로만 허용
function safeNext(n: string | null) {
  return n && n.startsWith("/") && !n.startsWith("//") ? n : "/";
}

export function AuthPage({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const params = useSearchParams();
  const version = useAppVersion();
  const next = safeNext(params.get("next"));
  const signup = mode === "signup";
  const [errors, setErrors] = useState<Fields>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const q = params.get("next") ? `?next=${encodeURIComponent(next)}` : "";

  async function login(email: string, password: string) {
    const r = await api<{ accessToken: string; expiresAt: string; user: User }>("/api/auth/login", {
      method: "POST",
      body: { email, password },
    });
    setSession({ token: r.accessToken, expiresAt: r.expiresAt, user: r.user });
    router.replace(next);
  }

  async function onSubmit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const v = (k: string) => String(f.get(k) ?? "");
    const email = v("email").trim();
    const password = v("password");
    const errs: Fields = {};
    if (signup) {
      const name = v("name").trim();
      if (name.length < 1 || name.length > 20) errs.name = "이름은 1–20자로 입력해 주세요.";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.email = "이메일 형식이 아니에요.";
      if (password.length < 8) errs.password = "8자 이상 입력해 주세요.";
      else if (password.length > 72) errs.password = "72자 이하로 입력해 주세요.";
      if (password !== v("passwordConfirm")) errs.passwordConfirm = "비밀번호가 서로 달라요.";
    } else {
      if (!email) errs.email = "이메일을 입력해 주세요.";
      if (!password) errs.password = "비밀번호를 입력해 주세요.";
    }
    setErrors(errs);
    setFormError(null);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      if (signup) await api<User>("/api/users", { method: "POST", body: { email, password, name: v("name").trim() } });
      await login(email, password);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.code === "INVALID_CREDENTIALS") setFormError("이메일 또는 비밀번호가 맞지 않아요.");
      else if (e.code === "EMAIL_TAKEN") setErrors({ email: "이미 가입된 이메일이에요." });
      else if (e.code === "VALIDATION_FAILED" && e.details.fields) setErrors(e.details.fields as Fields);
      else toast("잠시 문제가 생겼어요. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh flex flex-col">
      <main className="flex-1 w-full max-w-[1080px] mx-auto px-6 py-12 flex items-center">
        <div className="w-full flex flex-wrap bg-white border border-line rounded-modal overflow-hidden shadow-modal">
          <LoginBrandPanel />
          <section className="flex-[1_1_420px] p-[clamp(20px,5vw,40px)] flex flex-col gap-[22px]">
            <SegmentedTabs
              tabs={[
                { label: "로그인", href: `/login${q}`, selected: !signup, testId: "auth-tab-login" },
                { label: "회원가입", href: `/signup${q}`, selected: signup, testId: "auth-tab-signup" },
              ]}
            />
            <h1 className="text-[28px] font-extrabold tracking-display">
              {signup ? "새 계정 만들기" : "다시 오셨네요"}
            </h1>
            <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
              {signup && (
                <TextField
                  label="이름"
                  name="name"
                  autoComplete="name"
                  placeholder="홍길동"
                  error={errors.name}
                  data-testid="auth-name"
                />
              )}
              <TextField
                label="이메일"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                error={errors.email}
                data-testid="auth-email"
              />
              <TextField
                label="비밀번호"
                name="password"
                type="password"
                autoComplete={signup ? "new-password" : "current-password"}
                placeholder="8자 이상"
                error={errors.password}
                data-testid="auth-password"
              />
              {signup && (
                <TextField
                  label="비밀번호 확인"
                  name="passwordConfirm"
                  type="password"
                  autoComplete="new-password"
                  error={errors.passwordConfirm}
                  data-testid="auth-password-confirm"
                />
              )}
              {formError && (
                <InlineAlert tone="error" compact data-testid="auth-error">
                  {formError}
                </InlineAlert>
              )}
              <Button type="submit" size="lg" loading={busy} className="w-full mt-1" data-testid="auth-submit">
                {signup ? "가입하고 시작하기" : "로그인"}
              </Button>
            </form>
            <p className="text-[13px] text-ink-muted">
              로그인하면 보던 화면으로 돌아가요. 로그인 상태는 이 브라우저 탭에서만 유지돼요.
            </p>
          </section>
        </div>
      </main>
      <footer className="pb-6 text-center text-[13px] text-ink-muted">
        <b className="text-ink font-extrabold tracking-title">seatline</b> · <span className="num">web {version}</span>
      </footer>
    </div>
  );
}
