/**
 * The app's own address for links in emails. It comes from the settings, never
 * from the request: a caller controls the Host header, and a link built from it
 * could send the recipient's token to another site.
 */
export function appUrl(): string {
  const url =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXTAUTH_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL &&
      `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`) ||
    "http://localhost:3000";
  return url.replace(/\/+$/, "");
}
