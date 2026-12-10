FROM node:24 AS development

RUN corepack enable

# Create app directory
WORKDIR /nestjs_core

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

RUN pnpm install --frozen-lockfile

COPY . .

RUN pnpm run build

FROM node:24 AS production

ARG NODE_ENV=production
ENV NODE_ENV=${NODE_ENV}

RUN corepack enable

WORKDIR /nestjs_core

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

RUN pnpm install --frozen-lockfile

# RUN pnpm install --frozen-lockfile --prod

COPY .env ./
COPY ssl ./ssl
COPY locales ./locales

COPY --from=development /nestjs_core/dist ./dist

CMD ["node", "dist/main"]