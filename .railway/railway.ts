import { defineRailway, github, group, postgres, project, service } from "railway/iac";

export default defineRailway(() => {
  const itemizeCloudPostgres = postgres("itemize.cloud Postgres", { region: "us-east4-eqdc4a", volume: { alerts: { usage: { "100": {}, "80": {}, "95": {} } }, allowOnlineResize: true, region: "us-east4-eqdc4a", sizeMB: 5000 } });
  // Leave the database image under independent lifecycle management.
  delete itemizeCloudPostgres.source;
  itemizeCloudPostgres.image = "ghcr.io/railwayapp-templates/postgres-ssl:17";
  itemizeCloudPostgres.deploy = { multiRegionConfig: { "us-east4-eqdc4a": { numReplicas: 1 } } };
  const itemizeCloudFrontend = service("itemize.cloud Frontend", {
    source: github("codebymv/Itemize", { branch: "master", checkSuites: true, rootDirectory: "/frontend" }),
    build: { buildCommand: "npm run build && npm run build:check", buildEnvironment: "V3", builder: "NIXPACKS" },
    start: "node scripts/serve-spa.mjs",
    healthcheck: "/",
    healthcheckTimeout: 100,
    replicas: { "us-east4-eqdc4a": 1 },
    domains: ["itemize.cloud"],
  });
  const itemizeCloudGraphQLProduction = service("itemize.cloud GraphQL Production", {
    source: github("codebymv/Itemize", { branch: "master", checkSuites: true, rootDirectory: "/" }),
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "backend/Dockerfile.railway", watchPatterns: ["/backend/**", "/db/**", "/package.json", "/package-lock.json", "/frontend/package.json", "/.dockerignore", "/railway.json", "/workflow-registry.json"] },
    healthcheck: "/health",
    healthcheckTimeout: 30,
    deploy: { restartPolicyType: "ON_FAILURE", restartPolicyMaxRetries: 10 },
    preDeploy: "npm --prefix /app/db run migrate",
    replicas: { "us-east4-eqdc4a": 1 },
    domains: [{ domain: "api.itemize.cloud", port: 3100 }],
  });
  // Scheduled job deployed outside this repository, so it has no source here. Its variables stay unmanaged.
  const itemizeDatabaseRecovery = service("Itemize database recovery", {
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    deploy: { cronSchedule: "17 4 * * *", restartPolicyType: "NEVER" },
    replicas: { "us-east4-eqdc4a": 1 },
  });
  const ITEMIZE = group("ITEMIZE", [itemizeCloudPostgres, itemizeCloudFrontend]);

  return project("itemize.cloud", {
    variables: { managed: false },
    resources: [itemizeCloudGraphQLProduction, itemizeDatabaseRecovery, ITEMIZE],
  });
});
