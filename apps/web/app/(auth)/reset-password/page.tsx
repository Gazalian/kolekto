import { Suspense } from "react";
import { AuthShell } from "../../../components/AuthShell.tsx";
import { ResetPasswordForm } from "./ResetPasswordForm.tsx";

export const metadata = { title: "Reset password" };

export default function ResetPasswordPage() {
  return (
    <AuthShell title="Set a new password">
      <Suspense>
        <ResetPasswordForm />
      </Suspense>
    </AuthShell>
  );
}
