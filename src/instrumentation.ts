/** Runs once when the web server starts, so wrong settings stop it at once instead of failing on the first request. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { env, testLoginCode } = await import("./server/env");
  try {
    const e = env();
    if (e.LOGIN_TEST_CODE && !testLoginCode()) console.warn("LOGIN_TEST_CODE is ignored: it works only on localhost, or with LOGIN_TEST_PUBLIC=true.");
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
