import { Suspense } from "react";
import { AuthShell } from "../../../components/AuthShell.tsx";
import { VerifyForm } from "./VerifyForm.tsx";

export const metadata = { title: "Verify your email" };

export default function VerifyPage() {
  return (
    <AuthShell title="Verify your email" illustration="verification">
      <Suspense>
        <VerifyForm />
      </Suspense>
    </AuthShell>
  );
}
