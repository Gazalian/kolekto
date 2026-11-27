import { Suspense } from "react";
import { AuthShell } from "../../../components/AuthShell.tsx";
import { SignupForm } from "./SignupForm.tsx";

export const metadata = { title: "Create your Kolekto account" };

export default function SignupPage() {
  return (
    <AuthShell title="Create your Kolekto account">
      <Suspense>
        <SignupForm />
      </Suspense>
    </AuthShell>
  );
}
