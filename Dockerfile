FROM node:24-bookworm@sha256:2eff7bfe375e165896a9398f15ec98647a1882909c9fb31fca16dd3e1dfe3624
ENV COREPACK_HOME=/opt/corepack
RUN corepack enable && corepack install --global pnpm@11.9.0 && chmod -R a+rX "$COREPACK_HOME"
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src/ ./src/
COPY skills/code-review/SKILL.md ./skills/code-review/SKILL.md
RUN pnpm build
