import { Suspense } from "react";
import { AuthShell } from "../../../components/AuthShell.tsx";
import { ForgotPasswordForm } from "./ForgotPasswordForm.tsx";

export const metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return (
    <AuthShell title="Reset your password">
      <Suspense>
        <ForgotPasswordForm />
      </Suspense>
    </AuthShell>
  );
}
