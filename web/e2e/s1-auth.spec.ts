import { expect, test } from "@playwright/test";
import { newAccount, signup } from "./helpers";

test("[S1] 회원가입 → 로그인 → 새로고침 후 로그인 유지", async ({ page }) => {
  const unauthorized: string[] = [];
  page.on("response", (r) => {
    if (r.status() === 401) unauthorized.push(r.url());
  });
  const a = await signup(page, newAccount());
  // 로그아웃 상태를 만들고 로그인 화면에서 다시 로그인
  await page.evaluate(() => sessionStorage.clear());
  await page.goto("/login?next=/");
  await page.getByTestId("auth-email").fill(a.email);
  await page.getByTestId("auth-password").fill("wrong-password");
  await page.getByTestId("auth-submit").click();
  await expect(page.getByTestId("auth-error")).toHaveText("이메일 또는 비밀번호가 맞지 않아요.");
  await page.getByTestId("auth-password").fill(a.password);
  await page.getByTestId("auth-submit").click();
  await expect(page).toHaveURL("/");
  await expect(page.getByTestId("header-user-name")).toHaveText(a.name);
  await page.reload();
  await expect(page.getByTestId("header-user-name")).toHaveText(a.name);
  expect(unauthorized.filter((u) => !u.includes("/api/auth/login"))).toEqual([]);

  // 사용자 메뉴 → 로그아웃 → 홈, 로그인 버튼, 내 예매는 로그인으로
  await page.getByTestId("header-user").click();
  await expect(page.getByTestId("header-menu")).toContainText(a.email);
  await page.getByTestId("header-logout").click();
  await expect(page.getByTestId("toast")).toContainText("로그아웃했어요");
  await expect(page.getByTestId("header-login")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("header-login")).toBeVisible();
  await page.goto("/me/reservations");
  await expect(page).toHaveURL(/\/login\?next=/);
});

test("[S1] 로그인이 필요한 화면(내 예매)에서 로그아웃해도 홈으로", async ({ page }) => {
  await signup(page);
  await page.goto("/me/reservations");
  await page.getByTestId("header-user").click();
  await page.getByTestId("header-logout").click();
  await expect(page).toHaveURL("/");
  await expect(page.getByTestId("header-login")).toBeVisible();
  // 다시 로그인이 필요한 화면에 가면 이번에는 로그인으로
  await page.goto("/me/reservations");
  await expect(page).toHaveURL(/\/login\?next=/);
});

test("회원가입 입력 오류 문구", async ({ page }) => {
  await page.goto("/signup");
  await page.getByTestId("auth-name").fill("가");
  await page.getByTestId("auth-email").fill("not-an-email");
  await page.getByTestId("auth-password").fill("1234");
  await page.getByTestId("auth-password-confirm").fill("12345");
  await page.getByTestId("auth-submit").click();
  await expect(page.getByTestId("field-error-email")).toHaveText("이메일 형식이 아니에요.");
  await expect(page.getByTestId("field-error-password")).toHaveText("8자 이상 입력해 주세요.");
  await expect(page.getByTestId("field-error-passwordConfirm")).toHaveText("비밀번호가 서로 달라요.");
});
