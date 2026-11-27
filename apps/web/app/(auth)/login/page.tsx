import { Suspense } from "react";
import { AuthShell } from "../../../components/AuthShell.tsx";
import { LoginForm } from "./LoginForm.tsx";

export const metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <AuthShell title="Sign in to Kolekto">
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthShell>
  );
}
