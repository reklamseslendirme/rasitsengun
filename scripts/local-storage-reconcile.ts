import { PrismaClient } from "@prisma/client";
import { defaultOperationPaths, sqliteDatasourceUrl } from "../lib/operations/local-safety";
import { reconcileLocalStorage } from "../lib/operations/storage-reconciliation";

async function main() {
  const paths = defaultOperationPaths();
  const database = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(paths.databasePath) } } });
  try {
    const documents = await database.document.findMany({ select: { id: true, fileUrl: true, mimeType: true, size: true, isActive: true } });
    const report = await reconcileLocalStorage({ storageRoot: paths.storageRoot, documents });
    console.log(JSON.stringify({
      metadataCount: report.metadataCount,
      physicalFileCount: report.physicalFileCount,
      issueCount: report.issueCount,
      counts: report.counts,
      writesPerformed: report.writesPerformed
    }, null, 2));
  } finally {
    await database.$disconnect();
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Storage reconciliation failed.");
  process.exitCode = 1;
});
