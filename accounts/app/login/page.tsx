import { BASE_PATH } from "@/lib/base";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="login panel">
      <h1 style={{ fontSize: 20, marginTop: 0 }}>Timeless Accounts</h1>
      <p className="muted">Enter the staff password</p>
      {error && <div className="error">Wrong password</div>}
      <form method="post" action={`${BASE_PATH}/api/login`}>
        <input type="password" name="password" autoFocus required placeholder="Password" />
        <button className="btn primary" type="submit">Sign in</button>
      </form>
    </main>
  );
}
