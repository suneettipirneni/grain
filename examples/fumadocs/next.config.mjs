import { createMDX } from 'fumadocs-mdx/next';

export default createMDX()({ devIndicators: false, agentRules: false, experimental: { agentUpgrade: false } });
