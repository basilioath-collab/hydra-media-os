import type { NextConfig } from 'next';
const config: NextConfig = {
  poweredByHeader: false,
  agentRules: false,
  output: 'standalone',
  outputFileTracingRoot: process.cwd().endsWith('/apps/web') ? process.cwd().slice(0, -9) : process.cwd(),
};
export default config;
