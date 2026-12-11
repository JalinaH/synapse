/** @type {import("next").NextConfig} */
const nextConfig = {
  reactCompiler: true,
  // Emit a self-contained server in .next/standalone so the Docker image
  // ships only the files the app needs, not all of node_modules.
  output: "standalone",
  poweredByHeader: false,
  // Static headers for every response. The Content-Security-Policy needs a
  // per-request nonce, so it is set in src/proxy.ts instead.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
