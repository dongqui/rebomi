# @rebomi/api 운영 이미지. 빌드 컨텍스트는 저장소 루트다:
#   docker build -f apps/api/Dockerfile -t rebomi-api .
# apps/worker/Dockerfile 과는 패키지 이름과 마지막 단계만 다르다 — 함께 고친다.
# 배포 절차는 docs/workflow/deploy.md.

FROM node:22-bookworm-slim AS base
ENV CI=true
# pnpm 버전은 루트 package.json 의 packageManager 를 따른다.
RUN corepack enable
WORKDIR /app

# package.json 과 잠금 파일만 모은다. 소스만 바뀌면 의존성 설치 층은 캐시에서 온다.
FROM base AS manifests
COPY . /src
RUN cd /src \
  && find . -name package.json -not -path '*/node_modules/*' -exec cp --parents {} /app \; \
  && cp pnpm-lock.yaml pnpm-workspace.yaml /app/

FROM base AS build
COPY --from=manifests /app .
RUN pnpm install --frozen-lockfile --filter "@rebomi/api..."
COPY . .
RUN pnpm --filter "@rebomi/api..." run build \
  && mkdir /out \
  && find apps packages -maxdepth 2 -name dist -type d -exec cp -r --parents {} /out \; \
  && cp -r --parents packages/db/migrations /out

# 운영 의존성만. devDependencies(typescript, vitest, drizzle-kit …)는 들어가지 않는다.
FROM base AS deps
COPY --from=manifests /app .
RUN pnpm install --frozen-lockfile --prod --filter-prod "@rebomi/api..."

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app .
COPY --from=build /out .
# 루트가 아닌 사용자(공식 이미지의 node, uid 1000)로 돈다.
USER node
# 포트는 환경변수 PORT(없으면 3001)이고 0.0.0.0 에 묶인다 — Railway가 PORT 를 넣는다.
EXPOSE 3001
# node 가 PID 1 이라 SIGTERM 을 직접 받아 연결을 닫고 끝낸다(src/server.ts).
# 마이그레이션은 같은 이미지의 `node packages/db/dist/migrate-cli.js` 다.
CMD ["node", "apps/api/dist/server.js"]
