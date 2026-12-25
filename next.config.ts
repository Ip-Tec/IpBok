import type { NextConfig } from "next";
import withPWA from "next-pwa";

const nextConfig: NextConfig = {
  turbopack: {},
};

export default withPWA({
  dest: "public",
  // next-pwa is typed against its own, older copy of Next.js
})(nextConfig as unknown as Parameters<ReturnType<typeof withPWA>>[0]);
