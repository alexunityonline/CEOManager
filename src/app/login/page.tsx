import type { Metadata } from "next";
import { AppWordmark } from "@/components/brand/app-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { safeNextPath } from "@/lib/auth/gate";

export const metadata: Metadata = { title: "Sign in · CEO Manager" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const failed = params.error === "1";

  return (
    <main className="relative flex flex-1 items-center justify-center overflow-hidden bg-[var(--brand-ink)] p-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative brand pattern */}
      <img
        src="/brand/unity-pattern-dark.jpg"
        alt=""
        aria-hidden="true"
        className="absolute inset-0 size-full object-cover opacity-25"
      />
      <form
        action="/api/login"
        method="post"
        className="relative w-full max-w-sm space-y-5 rounded-2xl border border-hud-line bg-hud-panel-2 p-8 shadow-xl"
      >
        <div>
          <h1>
            <AppWordmark width={260} />
          </h1>
          <p className="mt-3 text-sm text-hud-muted">Sign in to your dashboard.</p>
        </div>
        <input type="hidden" name="next" value={next} />
        <div className="space-y-2">
          <Label htmlFor="password" className="hud-label">Password</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            autoFocus
            required
            aria-invalid={failed || undefined}
            aria-describedby={failed ? "password-error" : undefined}
          />
          {failed && (
            <p id="password-error" className="text-sm text-destructive">
              That password is not right. Try again.
            </p>
          )}
        </div>
        <Button type="submit" size="lg" className="w-full">
          Sign in
        </Button>
      </form>
    </main>
  );
}
