/** Runs once when the web server starts, so wrong settings stop it at once instead of failing on the first request. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { env } = await import("./server/env");
  try {
    env();
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
