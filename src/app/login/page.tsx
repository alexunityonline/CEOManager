import type { Metadata } from "next";
import { JeffWordmark } from "@/components/brand/jeff-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { safeNextPath } from "@/lib/auth/gate";

export const metadata: Metadata = { title: "Sign in · JEFF" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const failed = params.error === "1";

  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <form action="/api/login" method="post" className="hud-panel w-full max-w-xs space-y-4 p-5">
        <div className="flex flex-col items-center">
          <h1>
            <JeffWordmark width={200} />
          </h1>
          <p className="hud-label mt-2 text-[9px]">Performance command centre</p>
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
        <Button type="submit" className="w-full">
          Sign in
        </Button>
      </form>
    </main>
  );
}
