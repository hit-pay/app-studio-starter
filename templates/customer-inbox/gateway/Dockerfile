# The gateway as one container. Build from the template's root, because the gateway shares code with backend/:
#   docker build -f gateway/Dockerfile -t customer-inbox-gateway .
#   docker run --env-file gateway/.env -p 4100:4100 customer-inbox-gateway
FROM oven/bun:1 AS build
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile && bun build gateway/src/server.ts --target bun --outfile /out/gateway.js

FROM oven/bun:1-slim
WORKDIR /app
COPY --from=build /out/gateway.js .
ENV PORT=4100
EXPOSE 4100
USER bun
HEALTHCHECK --interval=30s --timeout=5s CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4100) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["bun", "gateway.js"]
