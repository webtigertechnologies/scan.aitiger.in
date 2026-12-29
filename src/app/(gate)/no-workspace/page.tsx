import { ActionForm } from "@/components/client";

export const metadata = { title: "No workspace" };
export default function Page() {
  return (
    <div className="stack-l">
      <h2>You are not in any workspace</h2>
      <p>Your access may have been turned off. Ask an administrator to invite you again, or sign out and create a new account.</p>
      <ActionForm to="auth/signout" submit="Sign out" next="/signin" />
    </div>
  );
}
