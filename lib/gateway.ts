const DEFAULT_CALLBACK_ORIGINS = "https://ipcosy.vercel.app";

/**
 * True when the address belongs to IpCosy. Set IPCOSY_CALLBACK_ORIGINS to a
 * comma-separated list of origins to replace the default.
 */
export function isAllowedCallbackUrl(value: unknown): value is string {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const allowed = (process.env.IPCOSY_CALLBACK_ORIGINS || DEFAULT_CALLBACK_ORIGINS)
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  const url = new URL(value);
  return /^https?:$/.test(url.protocol) && allowed.includes(url.origin);
}

/** Caller-supplied metadata may add fields but never replace the fixed ones. */
export function buildGatewayMetadata(extra: unknown, email: string) {
  const additional =
    extra && typeof extra === "object" && !Array.isArray(extra) ? extra : {};
  return {
    ...additional,
    product: "ipcosy",
    source: "ip-bok",
    purpose: "feature_unlock",
    original_email: email,
  };
}
