import { useState, type FormEvent } from "react";
import { errorMessage } from "@hetal/core/client";
import { Button, Field, Input, Notice, enterAdvance } from "@hetal/ui";
import { useApp } from "../context";
import { Logo } from "../parts/Logo";

export function LoginScreen() {
  const { client, setUser, platform } = useApp();
  const [email, setEmail] = useState(() => localStorage.getItem("hetal:email") ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = await client.login(email.trim(), password);
      localStorage.setItem("hetal:email", email.trim());
      setUser(user);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    // Scrolls by itself: on a phone held sideways, or with the keyboard up, the card is taller than the screen.
    <main className="relative h-full overflow-y-auto overscroll-contain bg-canvas">
      {/* Two soft lights in the logo's orange, drifting slowly behind the card. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <span className="drift absolute -top-48 -left-40 size-[40rem] rounded-full bg-[radial-gradient(closest-side,var(--color-brand-200),transparent)]" />
        <span className="drift absolute -right-40 -bottom-56 size-[44rem] rounded-full bg-[radial-gradient(closest-side,var(--color-brand-100),transparent)] [animation-delay:-7s]" />
      </div>
      <div className="relative grid min-h-full place-items-center pt-[max(1rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))]">
        <div className="card-enter w-full max-w-sm rounded-sheet bg-surface/90 p-6 shadow-2xl ring-1 ring-border backdrop-blur-sm sm:p-8">
          <Logo className="mb-6 justify-center sm:mb-8" large />
          <form
            className="space-y-4"
            onSubmit={submit}
            onKeyDown={(e) => {
              // Enter on the last field signs in; before that it moves on.
              if (e.key === "Enter" && (e.target as HTMLInputElement).type !== "password") enterAdvance(e);
            }}
          >
            <Field label="E-mail" htmlFor="email">
              <Input id="email" type="email" autoComplete="username" autoFocus={!email} required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Password" htmlFor="password">
              <Input id="password" type="password" autoComplete="current-password" autoFocus={Boolean(email)} required value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            {error ? <Notice tone="error">{error}</Notice> : null}
            <Button type="submit" fullWidth size="lg" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        </div>
      </div>
    </main>
  );
}
