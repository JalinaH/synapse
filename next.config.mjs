/** @type {import("next").NextConfig} */
const nextConfig = {
  reactCompiler: true,
  // Emit a self-contained server in .next/standalone so the Docker image
  // ships only the files the app needs, not all of node_modules.
  output: "standalone",
};

export default nextConfig;
